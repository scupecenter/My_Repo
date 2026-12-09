-- 9526_dash_rsl_tolerance (contract 0.15.9526): the MW RSL tolerance of the dashboard is a setting, and the card "rsl_tolerance" joins the card catalogue.
-- Mirror: apps/api/prisma/migrations/9526_dash_rsl_tolerance/migration.sql (kept identical).
--
-- WHAT. One setting dashboard.rsl_tolerance {tolerance_db: 3} (the owner default of 2026-11-15: 3 dB, shown as a setting), with its read and write doors
-- (a reason of 3+ characters, the version, one audit row dashboard_rsl_tolerance_update with before and after), written like dashboard.target_policy (0524).
-- The card "rsl_tolerance" (MW links outside the tolerance, with the deviation histogram) is added to dashboard_settings_catalogue() by patching its stored
-- text in place, only when missing; it shows on a tab only after an admin adds it there (off by default). The figures read column CZ (RSL Deviation) of the
-- site master through GET /dashboard/extras. No table, no grant on a table and no permission change.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('dashboard.rsl_tolerance', '{"tolerance_db": 3}'::jsonb,
        '9526: MW RSL tolerance {tolerance_db: number, 0.1 to 20}. A link whose RSL deviation (site master column CZ) is more than this many dB away from zero counts as outside the tolerance on the dashboard. Default 3. Changed only through admin_set_dashboard_rsl_tolerance.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_dash_rsl ON settings;
DROP TRIGGER IF EXISTS b_settings_dash_rsl_update ON settings;
DROP TRIGGER IF EXISTS b_settings_dash_rsl_delete ON settings;
CREATE TRIGGER b_settings_dash_rsl BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'dashboard.rsl_tolerance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dash_rsl_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'dashboard.rsl_tolerance' OR NEW.key = 'dashboard.rsl_tolerance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dash_rsl_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'dashboard.rsl_tolerance') EXECUTE FUNCTION settings_guarded_keys();

-- The tolerance as stored, sanitised: a missing, malformed or out-of-range value reads as the default 3.
CREATE OR REPLACE FUNCTION dashboard_rsl_tolerance_cfg() RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; n numeric;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'dashboard.rsl_tolerance';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' AND jsonb_typeof(v -> 'tolerance_db') = 'number' THEN
    n := (v ->> 'tolerance_db')::numeric;
    IF n >= 0.1 AND n <= 20 THEN RETURN n; END IF;
  END IF;
  RETURN 3;
END $$;

CREATE OR REPLACE FUNCTION dashboard_rsl_tolerance_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'dashboard.rsl_tolerance';
  RETURN jsonb_build_object(
    'tolerance_db', public.dashboard_rsl_tolerance_cfg(),
    'default_db', 3,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('dashboard.rsl_tolerance'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_dashboard_rsl_tolerance(p_tolerance_db numeric, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_tolerance_db IS NULL OR p_tolerance_db < 0.1 OR p_tolerance_db > 20 OR p_tolerance_db <> round(p_tolerance_db, 1) THEN
    PERFORM public.wfe_err1('/tolerance_db', 'invalid', 'Enter a tolerance from 0.1 to 20 dB, with at most one decimal.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.rsl_tolerance', '{"tolerance_db": 3}'::jsonb,
          '9526: MW RSL tolerance {tolerance_db: number, 0.1 to 20}. A link whose RSL deviation (site master column CZ) is more than this many dB away from zero counts as outside the tolerance on the dashboard. Default 3. Changed only through admin_set_dashboard_rsl_tolerance.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.rsl_tolerance' FOR UPDATE;
  cur := public.dashboard_rsl_tolerance_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'tolerance_db')::numeric = p_tolerance_db THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the RSL tolerance.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('tolerance_db', p_tolerance_db),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.rsl_tolerance';
  res := public.dashboard_rsl_tolerance_state();
  PERFORM public.log_audit_write('dashboard_rsl_tolerance_update', 'setting', 'dashboard.rsl_tolerance',
    jsonb_build_object('tolerance_db', cur -> 'tolerance_db'),
    jsonb_build_object('tolerance_db', res -> 'tolerance_db'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dashboard_rsl_tolerance_cfg()', 'dashboard_rsl_tolerance_state()', 'admin_set_dashboard_rsl_tolerance(numeric,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dashboard_rsl_tolerance_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_dashboard_rsl_tolerance(numeric, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION dashboard_rsl_tolerance_cfg() FROM pmis_app;
  END IF;
END $$;

-- The card joins the catalogue of Settings > Screens > Dashboard by patching the stored function text (never replacing the whole function), before the regions
-- card. Idempotent. Raises when the function has no regions card to anchor on.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"rsl_tolerance"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"rsl_tolerance","label_en":"MW links outside the RSL tolerance","label_ar":"وصلات الميكروويف خارج حد RSL"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
