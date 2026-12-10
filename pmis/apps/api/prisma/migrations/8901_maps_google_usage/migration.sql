-- 8901_maps_google_usage (contract 0.15.8901, MAPS-GOOGLE-USAGE-PERSIST): optional persistent monthly usage counters for the Google Maps caps of 8900.
-- Mirror: db/sql/8901_maps_google_usage.sql (kept byte-identical).
--
-- WHY. 8900 counts the calls per month and feature in the server process: a restart (deploy, crash, a second process) loses the counts and the
--   monthly caps restart at zero. The owner asked for a follow-up that keeps the counts across restarts.
-- WHAT THIS ADDS (and nothing else):
--   1. Table maps_google_usage (usage_month, feature, used): one row per month and feature. Deny by default: RLS on, the only policy is for
--      pmis_definer; pmis_app has NO direct grant on the table.
--   2. maps_usage_add(month, feature, n): the one atomic counter door (upsert, answers the new count). maps_usage_month(month): the read of one
--      month. Both SECURITY DEFINER, revoked from PUBLIC, executable by pmis_definer and pmis_app only.
--   3. The guarded ui.features map.google object gains `persist_usage` (boolean, false): while off everything stays exactly as 8900 (counts in the
--      process); while on the API counts through the two doors above. ui_features_seed() and ui_features_validate() are patched IN PLACE and
--      idempotently (never rebuilt from an old base). No new permission key, no role, no grant change, no route.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS maps_google_usage (
  usage_month text NOT NULL CHECK (usage_month ~ '^[0-9]{4}-[0-9]{2}$'),
  feature text NOT NULL CHECK (feature IN ('geocoding', 'places', 'routes', 'tiles')),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0 AND used <= 999999999),
  PRIMARY KEY (usage_month, feature)
);
REVOKE ALL ON maps_google_usage FROM PUBLIC;
-- Deny by default: RLS is on and the only policy is for pmis_definer (the owner of the functions below). Every other role, pmis_app included, sees no row.
ALTER TABLE maps_google_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE maps_google_usage FORCE ROW LEVEL SECURITY;  -- the table owner obeys the same policy: only the definer doors reach the rows
DROP POLICY IF EXISTS maps_google_usage_definer ON maps_google_usage;
CREATE POLICY maps_google_usage_definer ON maps_google_usage FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION maps_usage_add(p_month text, p_feature text, p_n integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v integer;
BEGIN
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-[0-9]{2}$' THEN RAISE EXCEPTION 'maps_usage_add: the month is YYYY-MM' USING ERRCODE = '22023'; END IF;
  IF p_feature NOT IN ('geocoding', 'places', 'routes', 'tiles') THEN RAISE EXCEPTION 'maps_usage_add: unknown feature' USING ERRCODE = '22023'; END IF;
  IF p_n IS NULL OR p_n < 1 OR p_n > 1000 THEN RAISE EXCEPTION 'maps_usage_add: the count is 1 to 1000' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.maps_google_usage (usage_month, feature, used) VALUES (p_month, p_feature, p_n)
  ON CONFLICT (usage_month, feature) DO UPDATE SET used = maps_google_usage.used + p_n
  RETURNING used INTO v;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION maps_usage_month(p_month text) RETURNS TABLE(feature text, used integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-[0-9]{2}$' THEN RAISE EXCEPTION 'maps_usage_month: the month is YYYY-MM' USING ERRCODE = '22023'; END IF;
  RETURN QUERY SELECT u.feature, u.used FROM public.maps_google_usage u WHERE u.usage_month = p_month;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['maps_usage_add(text,text,integer)', 'maps_usage_month(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
  GRANT SELECT, INSERT, UPDATE, DELETE ON maps_google_usage TO pmis_definer;
END $$;

-- The guarded ui.features map.google object gains `persist_usage` (false): seed and validation patched in place, idempotently.
DO $$
DECLARE
  def text;
  seed_marker text := '"hard_stop": true, "region": ""}}';
  seed_add text := '"hard_stop": true, "region": "", "persist_usage": false}}';
  keys_marker text := '''cap_geocoding'', ''cap_places'', ''cap_routes'', ''cap_tiles'', ''alert_percent'', ''hard_stop'', ''region'') THEN';
  keys_add text := '''cap_geocoding'', ''cap_places'', ''cap_routes'', ''cap_tiles'', ''alert_percent'', ''hard_stop'', ''region'', ''persist_usage'') THEN';
  bool_marker text := 'ARRAY[''enabled'', ''geocoding'', ''places'', ''routing'', ''road_tiles'', ''satellite'', ''street_view'', ''click_pin'', ''hard_stop'']';
  bool_add text := 'ARRAY[''enabled'', ''geocoding'', ''places'', ''routing'', ''road_tiles'', ''satellite'', ''street_view'', ''click_pin'', ''hard_stop'', ''persist_usage'']';
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"persist_usage"' IN def) = 0 THEN
    n := (length(def) - length(replace(def, seed_marker, ''))) / length(seed_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_seed(): the google seed anchor was found % times', n; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('persist_usage' IN def) = 0 THEN
    n := (length(def) - length(replace(def, keys_marker, ''))) / length(keys_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the google key list anchor was found % times', n; END IF;
    EXECUTE replace(def, keys_marker, keys_add);
    def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
    n := (length(def) - length(replace(def, bool_marker, ''))) / length(bool_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the google boolean list anchor was found % times', n; END IF;
    EXECUTE replace(def, bool_marker, bool_add);
  END IF;
END $$;

-- Data reset coverage (0152 pattern, as in 5067_site_weather_reset): the monthly usage counters
-- are operational counters, so they go with the kpi part (DELETE). data_reset_plan() and
-- data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[]) are accumulating functions:
-- the stored text is patched in place and idempotently (0887 pattern), never redefined from an
-- old base. No policy or permission key change; one grant of SELECT, UPDATE, DELETE to the
-- reset owner role (the counter is both read and zeroed on a reset).

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''maps_google_usage''' IN def) = 0 THEN
    IF position('(''company_score_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the company_score_history row was not found'; END IF;
    def := replace(def, '(''company_score_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''),',
      '(''company_score_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''), (''maps_google_usage'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''maps_google_usage''' IN def) = 0 THEN
    IF position('''dash_snapshot_runs'', ''snag_photos'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''dash_snapshot_runs'', ''snag_photos'', ',
      '''dash_snapshot_runs'', ''maps_google_usage'', ''snag_photos'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE, DELETE ON public.maps_google_usage TO pmis_reset_owner;
