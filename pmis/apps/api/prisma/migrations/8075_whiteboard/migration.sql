-- 8075_whiteboard (FT-37, contract 0.15.8075): the whiteboard — a personal visual canvas (draw freehand, lines, arrows, rectangles,
-- ellipses and text), saved under a title and reopened later.
-- Mirror: apps/api/prisma/migrations/8075_whiteboard/migration.sql (kept byte-identical).
--
-- Additive and personal, after the personal record templates (0741). A board is the caller's own: nobody else sees it, there is nothing
-- shared and nothing public. A board only stores the drawing; opening one changes nothing else. Archived, never deleted.
--   1. user_whiteboards: at most 60 active per person, titles unique per person among the active ones, the drawing at most 64 KB.
--   2. The feature is Settings-configurable: one settings row `whiteboard.enabled` (default on — the whiteboard needs no external
--      activation). Read by every signed-in user; changed only through admin_set_whiteboard_enabled (System Admin or an all-regions
--      settings delegate, reason, step-up, If-Match, audited whiteboard_enabled_update). While off, saving fails feature_disabled and
--      the menu entry hides; the boards stay stored.
--   3. wb_list(), wb_open(id), wb_save(id, title, doc), wb_archive(id), wb_settings_state(), admin_set_whiteboard_enabled(...).

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('whiteboard.enabled', '{"enabled": true}'::jsonb, 'FT-37 (8075): the whiteboard is on. Changed only through admin_set_whiteboard_enabled.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE user_whiteboards (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  doc         jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object' AND jsonb_typeof(doc -> 'elements') = 'array' AND jsonb_array_length(doc -> 'elements') <= 2000 AND pg_column_size(doc) <= 65536),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_whiteboards_title_uq ON user_whiteboards (user_id, lower(btrim(title))) WHERE is_active;

ALTER TABLE user_whiteboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_whiteboards FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON user_whiteboards FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON user_whiteboards FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION whiteboard_enabled() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: a signed-in actor only; the only caller outside the wb_* doors is the signed-in /me menu.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'whiteboard.enabled'), true);
END $$;

CREATE OR REPLACE FUNCTION wb_json(t public.user_whiteboards) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', t.id, 'title', t.title, 'doc', t.doc,
    'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updated_at', to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
$$;

CREATE OR REPLACE FUNCTION wb_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  -- grant-gate: a signed-in actor only (the rows are also scoped to the actor below).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(public.wb_json(t) ORDER BY t.updated_at DESC) FROM public.user_whiteboards t WHERE t.user_id = a AND t.is_active), '[]'::jsonb),
    'enabled', public.whiteboard_enabled());
END $$;

CREATE OR REPLACE FUNCTION wb_open(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_whiteboards%ROWTYPE;
BEGIN
  -- grant-gate: a signed-in actor only (the rows are also scoped to the actor below).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.user_whiteboards x WHERE x.id = p_id AND x.user_id = a AND x.is_active;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The whiteboard does not exist.'); END IF;
  RETURN public.wb_json(t);
END $$;

CREATE OR REPLACE FUNCTION wb_save(p_id uuid, p_title text, p_doc jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n text := btrim(coalesce(p_title, '')); t public.user_whiteboards%ROWTYPE;
BEGIN
  -- grant-gate: a signed-in actor only (the rows are also scoped to the actor below).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.whiteboard_enabled() THEN PERFORM public.sv_fail('feature_disabled', 'The whiteboard is off.'); END IF;
  IF n = '' OR char_length(n) > 80 THEN PERFORM public.sv_fail('validation_failed', 'A whiteboard title has 1 to 80 characters.'); END IF;
  IF p_doc IS NULL OR jsonb_typeof(p_doc) <> 'object' OR jsonb_typeof(p_doc -> 'elements') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_doc -> 'elements') > 2000 OR pg_column_size(p_doc) > 65536 THEN
    PERFORM public.sv_fail('validation_failed', 'The drawing must be an object with at most 2000 elements and 64 KB.');
  END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.user_whiteboards x WHERE x.user_id = a AND x.is_active) >= 60 THEN PERFORM public.sv_fail('validation_failed', 'At most 60 whiteboards. Archive one you no longer use.'); END IF;
    IF EXISTS (SELECT 1 FROM public.user_whiteboards x WHERE x.user_id = a AND x.is_active AND lower(btrim(x.title)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'You already have a whiteboard with this title.'); END IF;
    INSERT INTO public.user_whiteboards (user_id, title, doc) VALUES (a, n, p_doc) RETURNING * INTO t;
  ELSE
    IF EXISTS (SELECT 1 FROM public.user_whiteboards x WHERE x.user_id = a AND x.is_active AND x.id <> p_id AND lower(btrim(x.title)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'You already have a whiteboard with this title.'); END IF;
    UPDATE public.user_whiteboards x SET title = n, doc = p_doc, updated_at = clock_timestamp() WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;
    IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The whiteboard does not exist.'); END IF;
  END IF;
  RETURN public.wb_json(t);
END $$;

CREATE OR REPLACE FUNCTION wb_archive(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_whiteboards%ROWTYPE;
BEGIN
  -- grant-gate: a signed-in actor only (the rows are also scoped to the actor below).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.user_whiteboards x SET is_active = false, updated_at = clock_timestamp() WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The whiteboard does not exist.'); END IF;
  RETURN public.wb_json(t);
END $$;

CREATE OR REPLACE FUNCTION wb_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE adm boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL;
  RETURN jsonb_build_object(
    'enabled', public.whiteboard_enabled(),
    'version', public.settings_etag('whiteboard.enabled'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'whiteboard.enabled'),
    'can_edit', adm);
END $$;

CREATE OR REPLACE FUNCTION admin_set_whiteboard_enabled(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur boolean; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('whiteboard.enabled', '{"enabled": true}'::jsonb, 'FT-37 (8075): the whiteboard is on. Changed only through admin_set_whiteboard_enabled.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'whiteboard.enabled' FOR UPDATE;
  cur := public.whiteboard_enabled();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('whiteboard.enabled') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL OR cur = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The whiteboard is already in this state.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'whiteboard.enabled';
  res := public.wb_settings_state();
  PERFORM public.log_audit_write('whiteboard_enabled_update', 'setting', 'whiteboard.enabled', jsonb_build_object('enabled', cur), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN res;
END $$;

-- Ownership and grants (0166 pattern)
DO $$
DECLARE f text;
BEGIN
  ALTER TABLE user_whiteboards OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['whiteboard_enabled()', 'wb_json(public.user_whiteboards)', 'wb_list()', 'wb_open(uuid)', 'wb_save(uuid,text,jsonb)', 'wb_archive(uuid)', 'wb_settings_state()', 'admin_set_whiteboard_enabled(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON user_whiteboards TO pmis_app;
    GRANT EXECUTE ON FUNCTION whiteboard_enabled(), wb_list(), wb_open(uuid), wb_save(uuid,text,jsonb), wb_archive(uuid), wb_settings_state(), admin_set_whiteboard_enabled(boolean,text,integer) TO pmis_app;
  END IF;
END $$;

GRANT INSERT, UPDATE ON public.settings TO pmis_definer;

DROP TRIGGER IF EXISTS settings_guarded_whiteboard_enabled_ins ON public.settings;
CREATE TRIGGER settings_guarded_whiteboard_enabled_ins BEFORE INSERT ON public.settings
  FOR EACH ROW WHEN (NEW.key = 'whiteboard.enabled') EXECUTE FUNCTION settings_guarded_keys();
DROP TRIGGER IF EXISTS settings_guarded_whiteboard_enabled_upd ON public.settings;
CREATE TRIGGER settings_guarded_whiteboard_enabled_upd BEFORE UPDATE ON public.settings
  FOR EACH ROW WHEN (OLD.key = 'whiteboard.enabled' OR NEW.key = 'whiteboard.enabled') EXECUTE FUNCTION settings_guarded_keys();
DROP TRIGGER IF EXISTS settings_guarded_whiteboard_enabled_del ON public.settings;
CREATE TRIGGER settings_guarded_whiteboard_enabled_del BEFORE DELETE ON public.settings
  FOR EACH ROW WHEN (OLD.key = 'whiteboard.enabled') EXECUTE FUNCTION settings_guarded_keys();

-- Data reset coverage (0152): personal data, KEPT with saved_views. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_whiteboards''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''user_whiteboards''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.user_whiteboards TO pmis_reset_owner;
