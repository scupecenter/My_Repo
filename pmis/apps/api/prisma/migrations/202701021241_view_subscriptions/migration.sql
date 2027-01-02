-- 202701021241_view_subscriptions (F10, plan docs/plans/2026-11-14-features-build-plan.md): subscribe to a saved view and get told, in the app only, when it changes.
-- Mirror: db/sql/202701021241_view_subscriptions.sql (kept byte-identical to prisma/migrations/202701021241_view_subscriptions/migration.sql).
--
-- WHAT. A person subscribes to a saved view they can read, in one of two modes:
--   * changes: an in-app notification (kind view_changed) the moment the view is changed by someone else (a new version of its filters, columns, sort, name or audience).
--   * digest: no instant notice; the daily digest step view_digest_notify() writes ONE in-app notification per person that lists the subscribed views that changed since the last digest.
-- In both modes the saved view list shows a "changed" marker on the view until its owner of the subscription opens it (vs_seen). Nothing is e-mailed, nothing leaves the application,
-- and nothing here changes a view, a task, a status, an owner or a date.
-- RIGHTS. Only a view the caller can read (sv_can_read) can be subscribed; a view that stops being readable (made private again, deactivated, the module right taken away) drops out of the list
-- and sends nothing. The view's own filters are never run for anyone else, so no row is ever disclosed. No permission key, no role, no widening.
-- TABLE. view_subscriptions: one row per person and view, row security closed to every role except the definer, read and written only by the doors below (owner sham_definer). Data reset: KEEP (a person's preference, next to saved_views).
-- Additive and SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS view_subscriptions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  view_id             uuid NOT NULL REFERENCES saved_views (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  mode                text NOT NULL DEFAULT 'changes' CHECK (mode IN ('changes', 'digest')),
  last_seen_version   integer NOT NULL CHECK (last_seen_version >= 1),
  last_digest_version integer NOT NULL CHECK (last_digest_version >= 1),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT view_subscriptions_unique UNIQUE (user_id, view_id)
);
CREATE INDEX IF NOT EXISTS view_subscriptions_view_idx ON view_subscriptions (view_id, mode);
ALTER TABLE view_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE view_subscriptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON view_subscriptions;
DROP POLICY IF EXISTS rls_seed_write ON view_subscriptions;
DROP POLICY IF EXISTS view_subscriptions_definer ON view_subscriptions;
CREATE POLICY view_subscriptions_definer ON view_subscriptions FOR ALL TO sham_definer USING (true) WITH CHECK (true);   -- definer only: no other role reads or writes the table
GRANT SELECT, INSERT, UPDATE, DELETE ON view_subscriptions TO sham_definer;

CREATE OR REPLACE FUNCTION public.vs_dto(p_sub uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'view_id', s.view_id, 'screen_key', v.screen_key, 'name', v.name, 'mode', s.mode, 'version', v.version,
                            'last_seen_version', s.last_seen_version, 'changed', v.version > s.last_seen_version,
                            'created_at', to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
  FROM public.view_subscriptions s JOIN public.saved_views v ON v.id = s.view_id WHERE s.id = p_sub
$$;

-- Subscribe (or change the mode of an existing subscription). Only a readable view; anything else answers not_found. Idempotent.
CREATE OR REPLACE FUNCTION public.vs_subscribe(p_view uuid, p_mode text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); v public.saved_views%ROWTYPE; s public.view_subscriptions%ROWTYPE; made boolean := false;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('changes', 'digest') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/mode', 'code', 'invalid', 'message', 'changes or digest.'))));
  END IF;
  SELECT * INTO v FROM public.saved_views WHERE id = p_view;
  IF NOT FOUND OR NOT public.sv_can_read(p_view, actor) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The saved view does not exist or is not visible to you.'));
  END IF;
  INSERT INTO public.view_subscriptions (user_id, view_id, mode, last_seen_version, last_digest_version) VALUES (actor, v.id, p_mode, v.version, v.version)
    ON CONFLICT (user_id, view_id) DO NOTHING RETURNING * INTO s;
  made := FOUND;
  IF NOT made THEN
    UPDATE public.view_subscriptions SET mode = p_mode, updated_at = now() WHERE user_id = actor AND view_id = v.id AND mode IS DISTINCT FROM p_mode RETURNING * INTO s;
    IF NOT FOUND THEN SELECT * INTO s FROM public.view_subscriptions WHERE user_id = actor AND view_id = v.id; ELSE made := true; END IF;
  END IF;
  IF made THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id) VALUES ('view_subscribe', 'view_subscription', s.id::text, jsonb_build_object('view_id', v.id, 'mode', s.mode), actor);
  END IF;
  RETURN public.vs_dto(s.id);
END $$;

-- Stop the caller's own subscription (needs no read right, so a view that went private can still be left). True when one was removed.
CREATE OR REPLACE FUNCTION public.vs_unsubscribe(p_view uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); s public.view_subscriptions%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.view_subscriptions WHERE user_id = actor AND view_id = p_view RETURNING * INTO s;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, actor_id) VALUES ('view_unsubscribe', 'view_subscription', s.id::text, jsonb_build_object('view_id', s.view_id, 'mode', s.mode), actor);
  RETURN true;
END $$;

-- The caller has opened the view: the "changed" marker goes. Returns the subscription, or null when the caller has none or can no longer read the view.
CREATE OR REPLACE FUNCTION public.vs_seen(p_view uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); s public.view_subscriptions%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.sv_can_read(p_view, actor) THEN RETURN NULL; END IF;
  UPDATE public.view_subscriptions s2 SET last_seen_version = greatest(s2.last_seen_version, v.version), updated_at = now()
    FROM public.saved_views v WHERE s2.user_id = actor AND s2.view_id = p_view AND v.id = s2.view_id AND s2.last_seen_version < v.version RETURNING s2.* INTO s;
  IF NOT FOUND THEN SELECT * INTO s FROM public.view_subscriptions WHERE user_id = actor AND view_id = p_view; END IF;
  IF s.id IS NULL THEN RETURN NULL; END IF;
  RETURN public.vs_dto(s.id);
END $$;

-- The caller's subscriptions to views they can still read, newest first, each with its "changed" flag.
CREATE OR REPLACE FUNCTION public.vs_mine() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.vs_dto(s.id) ORDER BY s.created_at DESC, s.id) FROM public.view_subscriptions s
                   WHERE s.user_id = actor AND public.sv_can_read(s.view_id, actor)), '[]'::jsonb);
END $$;

-- A view got a new version: one view_changed notification per instant-mode subscriber other than the person who changed it, only for people who can read it now.
CREATE OR REPLACE FUNCTION public.vs_notify_change() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u uuid; actor uuid := public.app_actor();
BEGIN
  IF NEW.version IS NOT DISTINCT FROM OLD.version THEN RETURN NEW; END IF;
  FOR u IN SELECT DISTINCT s.user_id FROM public.view_subscriptions s JOIN public.users x ON x.id = s.user_id AND x.status = 'active' AND x.deleted_at IS NULL
           WHERE s.view_id = NEW.id AND s.mode = 'changes' AND s.user_id IS DISTINCT FROM actor ORDER BY s.user_id LOOP
    IF NEW.is_active AND public.sv_can_read(NEW.id, u) THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body) VALUES (u, 'in_app', 'view_changed', left('Saved view changed: ' || NEW.name, 200),
        left('The saved view "' || NEW.name || '" (' || NEW.screen_key || ') has a new version (' || NEW.version::text || ').', 2000));
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS saved_views_notify_subscribers ON saved_views;
CREATE TRIGGER saved_views_notify_subscribers AFTER UPDATE OF version ON saved_views FOR EACH ROW EXECUTE FUNCTION public.vs_notify_change();

-- The daily digest step: ONE in-app notification per person with digest-mode subscriptions whose views changed since the last digest (a view counts once per version).
-- Idempotent for a day (the title carries the date). Returns the number written.
CREATE OR REPLACE FUNCTION public.view_digest_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d date := coalesce(p_day, public.cal_today()); n integer := 0; r record; ttl text;
BEGIN
  FOR r IN
    SELECT s.user_id, count(*)::int AS c, string_agg(v.name, ', ' ORDER BY v.name) FILTER (WHERE true) AS names
    FROM public.view_subscriptions s
    JOIN public.saved_views v ON v.id = s.view_id
    JOIN public.users x ON x.id = s.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
    WHERE s.mode = 'digest' AND v.version > s.last_digest_version AND v.is_active AND public.sv_can_read(s.view_id, s.user_id)
    GROUP BY s.user_id
  LOOP
    ttl := 'Saved view digest for ' || to_char(d, 'YYYY-MM-DD');
    IF NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = r.user_id AND nt.kind = 'view_digest' AND nt.title = ttl) THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body)
      VALUES (r.user_id, 'in_app', 'view_digest', ttl, left(r.c::text || ' saved view(s) you subscribed to changed: ' || r.names || '.', 2000));
      n := n + 1;
    END IF;
    UPDATE public.view_subscriptions s SET last_digest_version = v.version, updated_at = now()
      FROM public.saved_views v WHERE v.id = s.view_id AND s.user_id = r.user_id AND s.mode = 'digest' AND v.version > s.last_digest_version;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['vs_dto(uuid)', 'vs_subscribe(uuid,text)', 'vs_unsubscribe(uuid)', 'vs_seen(uuid)', 'vs_mine()', 'vs_notify_change()', 'view_digest_notify(date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    -- the doors and the daily job step are app calls (the job runs through the app role, like daily_digest_notify); vs_dto is an internal step and vs_notify_change the trigger body
    IF f IN ('vs_subscribe(uuid,text)', 'vs_unsubscribe(uuid)', 'vs_seen(uuid)', 'vs_mine()', 'view_digest_notify(date)') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): subscriptions are a person's preference tied to a kept saved view, so KEEP. data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''view_subscriptions''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: saved_views anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''view_subscriptions''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.view_subscriptions TO pmis_reset_owner;
