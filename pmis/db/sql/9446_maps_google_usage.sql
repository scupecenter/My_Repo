-- 9446_maps_google_usage: the monthly Google Maps call counter is kept in PostgreSQL instead of in the API process (P-L8 of the records review, 2026-12-08).
-- Mirror: db/sql/9446_maps_google_usage.sql (kept identical to prisma/migrations/9446_maps_google_usage/migration.sql). Needs 8900 and 1380.
-- 8900 counted calls per month and feature in a process Map: a restart gave back the whole monthly cap. This table keeps the count (one row per month and feature) so the
-- cap and the alert survive a restart and are shared by every API process. The per-person limiter of 8900 already uses the database (rate_limit_events, 1380) and is unchanged.
-- Access: row security on and forced, one policy for pmis_definer, pmis_app has no right on the table. The API reaches it only through two definer doors that need a signed-in actor:
--   maps_google_usage_add(month, feature, n, cap, hard_stop, alert_percent): one locked row; with a cap and the hard stop the call is refused (allowed false) and NOT counted when it would pass the cap;
--   maps_google_usage_get(month): the counts of one month.
-- It holds no personal data. Data reset: KEEP (usage statistics of a service, no site data). Idempotent. No permission widened.

CREATE TABLE IF NOT EXISTS maps_google_usage (
  month   text    NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  feature text    NOT NULL CHECK (feature IN ('geocoding', 'places', 'routes', 'tiles')),
  used    bigint  NOT NULL DEFAULT 0 CHECK (used >= 0),
  alerted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, feature)
);

ALTER TABLE maps_google_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE maps_google_usage FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS maps_google_usage_definer ON maps_google_usage;
CREATE POLICY maps_google_usage_definer ON maps_google_usage TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON maps_google_usage TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON maps_google_usage FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON maps_google_usage FROM sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON maps_google_usage FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION maps_google_usage_add(p_month text, p_feature text, p_n integer, p_cap bigint, p_hard_stop boolean, p_alert_percent integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_used bigint; v_alerted boolean; v_now boolean := false;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-[0-9]{2}$' OR p_feature IS NULL OR p_feature NOT IN ('geocoding', 'places', 'routes', 'tiles')
     OR p_n IS NULL OR p_n NOT BETWEEN 1 AND 1000 OR p_cap IS NULL OR p_cap < 0 OR p_alert_percent IS NULL OR p_alert_percent NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'maps_google_usage_add: bad arguments' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.maps_google_usage AS u (month, feature) VALUES (p_month, p_feature) ON CONFLICT (month, feature) DO NOTHING;
  SELECT u.used, u.alerted INTO v_used, v_alerted FROM public.maps_google_usage u WHERE u.month = p_month AND u.feature = p_feature FOR UPDATE;
  IF p_cap > 0 AND p_hard_stop AND v_used + p_n > p_cap THEN
    RETURN jsonb_build_object('allowed', false, 'used', v_used, 'alert_now', false);
  END IF;
  v_used := v_used + p_n;
  IF p_cap > 0 AND NOT v_alerted AND v_used * 100 >= p_cap * p_alert_percent THEN v_now := true; v_alerted := true; END IF;
  UPDATE public.maps_google_usage u SET used = v_used, alerted = v_alerted, updated_at = now() WHERE u.month = p_month AND u.feature = p_feature;
  RETURN jsonb_build_object('allowed', true, 'used', v_used, 'alert_now', v_now);
END $$;

CREATE OR REPLACE FUNCTION maps_google_usage_get(p_month text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-[0-9]{2}$' THEN RAISE EXCEPTION 'maps_google_usage_get: bad month' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(jsonb_object_agg(u.feature, u.used), '{}'::jsonb) INTO r FROM public.maps_google_usage u WHERE u.month = p_month;
  RETURN r;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['maps_google_usage_add(text,text,integer,bigint,boolean,integer)', 'maps_google_usage_get(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

-- Data reset coverage: KEEP, next to rate_limit_events. data_reset_plan() is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''maps_google_usage''' IN def) = 0 THEN
    IF position('''rate_limit_events'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor rate_limit_events was not found'; END IF;
    EXECUTE replace(def, '''rate_limit_events'',', '''rate_limit_events'', ''maps_google_usage'',');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.maps_google_usage TO pmis_reset_owner;
