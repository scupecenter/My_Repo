-- 202701021338_view_subscriptions (contract 0.15.1163, FR-11): subscribe to a saved view and get a digest of how many rows it matches.
-- Mirror: db/sql/202701021338_view_subscriptions.sql (kept identical).
--
-- Additive. Personal and permission-respecting, like the home pins (0344): a subscription is the caller's own, the subscribe check is the view's own
-- read check (sv_can_read), and the count in a digest is computed by the screen's own list endpoint for the caller (the web app reads it and posts it
-- here), so a digest never shows a row the person may not see. No grant, role, permission or audit change.
--   1. view_subscriptions: one row per caller and view, frequency daily or weekly, the last digest time and count.
--   2. view_subscribe(uuid, text) / view_unsubscribe(uuid): subscribe (or change the frequency) and unsubscribe.
--   3. view_subscriptions_list(): the caller's subscriptions with the view's name, screen and filters (inactive or unreadable views drop out).
--   4. view_digest_post(jsonb): for each due subscription named in the list, write one in-app notification with the count and how it changed,
--      and stamp the subscription. Idempotent: a subscription that is not due writes nothing. Uses the existing daily_digest and weekly_digest kinds.

CREATE TABLE view_subscriptions (
  user_id           uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  view_id           uuid NOT NULL REFERENCES saved_views(id) ON UPDATE CASCADE ON DELETE CASCADE,
  frequency         text NOT NULL CHECK (frequency IN ('daily', 'weekly')),
  last_digest_at    timestamptz,
  last_count        integer CHECK (last_count IS NULL OR last_count >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, view_id)
);
CREATE INDEX view_subscriptions_user ON view_subscriptions (user_id);

ALTER TABLE view_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE view_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON view_subscriptions FOR SELECT TO sham_app, pmis_app
  USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON view_subscriptions FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION view_subscribe(p_view uuid, p_frequency text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); v public.saved_views%ROWTYPE;
BEGIN
  IF p_frequency IS NULL OR p_frequency NOT IN ('daily', 'weekly') THEN
    PERFORM public.sv_fail('validation_failed', 'The frequency is daily or weekly.', '{"errors":[{"path":"/frequency","code":"invalid"}]}');
  END IF;
  SELECT * INTO v FROM public.saved_views x WHERE x.id = p_view;
  IF v.id IS NULL OR NOT v.is_active OR NOT public.sv_can_read(p_view, a) THEN
    PERFORM public.sv_fail('not_found', 'The view does not exist or is not visible to you.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.view_subscriptions s WHERE s.user_id = a AND s.view_id = p_view)
     AND (SELECT count(*) FROM public.view_subscriptions s WHERE s.user_id = a) >= 20 THEN
    PERFORM public.sv_fail('validation_failed', 'At most 20 subscribed views.', '{"errors":[{"path":"/view","code":"too_many"}]}');
  END IF;
  INSERT INTO public.view_subscriptions (user_id, view_id, frequency) VALUES (a, p_view, p_frequency)
  ON CONFLICT (user_id, view_id) DO UPDATE SET frequency = EXCLUDED.frequency;
  RETURN jsonb_build_object('view_id', p_view, 'frequency', p_frequency);
END $$;

CREATE OR REPLACE FUNCTION view_unsubscribe(p_view uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  DELETE FROM public.view_subscriptions s WHERE s.user_id = a AND s.view_id = p_view;
  RETURN jsonb_build_object('view_id', p_view, 'frequency', NULL);
END $$;

CREATE OR REPLACE FUNCTION view_subscriptions_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('view_id', v.id, 'name', v.name, 'screen_key', v.screen_key, 'filters', v.filters,
           'frequency', s.frequency, 'last_digest_at', s.last_digest_at, 'last_count', s.last_count,
           'due', s.last_digest_at IS NULL OR s.last_digest_at <= now() - CASE s.frequency WHEN 'daily' THEN interval '23 hours' ELSE interval '6 days 23 hours' END)
           ORDER BY v.name)
  FROM public.view_subscriptions s JOIN public.saved_views v ON v.id = s.view_id AND v.is_active
  WHERE s.user_id = a AND public.sv_can_read(v.id, a)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION view_digest_post(p_items jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n integer := 0; it jsonb; s public.view_subscriptions%ROWTYPE; v public.saved_views%ROWTYPE; c integer; body text;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 20 THEN
    PERFORM public.sv_fail('validation_failed', 'items must be a list of at most 20.', '{"errors":[{"path":"/items","code":"invalid"}]}');
  END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(it -> 'count') IS DISTINCT FROM 'number' OR (it ->> 'count')::numeric < 0 OR (it ->> 'count')::numeric <> trunc((it ->> 'count')::numeric)
       OR (it ->> 'view_id') !~ '^[0-9a-f-]{36}$' THEN
      PERFORM public.sv_fail('validation_failed', 'Each item needs a view_id and a whole count.', '{"errors":[{"path":"/items","code":"invalid"}]}');
    END IF;
    c := (it ->> 'count')::integer;
    SELECT * INTO s FROM public.view_subscriptions x WHERE x.user_id = a AND x.view_id = (it ->> 'view_id')::uuid FOR UPDATE;
    CONTINUE WHEN s.view_id IS NULL;
    CONTINUE WHEN s.last_digest_at IS NOT NULL
      AND s.last_digest_at > now() - CASE s.frequency WHEN 'daily' THEN interval '23 hours' ELSE interval '6 days 23 hours' END;
    SELECT * INTO v FROM public.saved_views x WHERE x.id = s.view_id;
    CONTINUE WHEN v.id IS NULL OR NOT v.is_active OR NOT public.sv_can_read(v.id, a);
    body := c::text || ' matching now'
      || CASE WHEN s.last_count IS NULL THEN '' WHEN c = s.last_count THEN ', no change since the last digest.'
              ELSE ', ' || (CASE WHEN c > s.last_count THEN '+' ELSE '-' END) || abs(c - s.last_count)::text || ' since the last digest.' END;
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    VALUES (a, 'in_app', CASE s.frequency WHEN 'daily' THEN 'daily_digest' ELSE 'weekly_digest' END,
            'View digest: ' || v.name, body, '/notifications', 'sites');
    UPDATE public.view_subscriptions x SET last_digest_at = now(), last_count = c WHERE x.user_id = a AND x.view_id = s.view_id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER TABLE view_subscriptions OWNER TO sham_definer;
  ALTER FUNCTION view_subscribe(uuid, text) OWNER TO sham_definer;
  ALTER FUNCTION view_unsubscribe(uuid) OWNER TO sham_definer;
  ALTER FUNCTION view_subscriptions_list() OWNER TO sham_definer;
  ALTER FUNCTION view_digest_post(jsonb) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION view_subscribe(uuid, text), view_unsubscribe(uuid), view_subscriptions_list(), view_digest_post(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION view_subscribe(uuid, text), view_unsubscribe(uuid), view_subscriptions_list(), view_digest_post(jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON view_subscriptions TO sham_app;
    GRANT EXECUTE ON FUNCTION view_subscribe(uuid, text), view_unsubscribe(uuid), view_subscriptions_list(), view_digest_post(jsonb) TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): a personal preference, KEEP with saved_views (the 0344 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''view_subscriptions''' IN def) = 0 THEN
    IF position('''home_view_pins''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''home_view_pins''', '''home_view_pins'', ''view_subscriptions''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.view_subscriptions TO sham_reset_owner;
GRANT SELECT ON users, notifications TO sham_definer;
GRANT INSERT ON notifications TO sham_definer;
GRANT SELECT, UPDATE ON view_subscriptions TO sham_definer;
REVOKE ALL ON view_subscriptions FROM sham_app, sham_app;  -- 1163: subscriptions only through the view_* definer doors (owner sham_definer)
