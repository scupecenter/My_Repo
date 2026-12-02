-- 3180 (N-129, contract 0.15.3180): the earned value cost indicators of the dashboard, CPI and CV, beside the existing SPI.
-- Mirror: db/sql/3180_evm_cpi_cv.sql (kept identical).
--
-- WHAT THIS ADDS (additive; no table, no existing function or grant changes except the catalogue patch below).
--   1. The setting dashboard.evm = {"enabled": false}: the switch of the cost indicators. It is OFF by default, guarded by
--      settings_guarded_keys like ui.identity (0130): it changes only through admin_set_dashboard_evm.
--   2. dashboard_evm_cfg() (the sanitised stored value), dashboard_evm_state() (the read door, any signed-in user) and
--      admin_set_dashboard_evm(p_enabled, p_reason, p_version) (the write door: System Admin or an all-regions delegate of settings
--      edit, a reason of 3+ characters, the version, one audit row dashboard_evm_update with before and after; the step-up is enforced
--      by the API like the finance readers setting, 0307).
--   3. The KPI codes cost_perf_index (unit ratio, higher is better) and cost_variance (unit money, higher is better) in the KPI
--      catalogue of dashboard_settings_catalogue(), patched into the stored function text as 0307 does, never by replacing the whole
--      function. The API lists and computes them only while the switch is on, so nothing appears or alerts until then. Their
--      thresholds are edited in the existing threshold editor and the existing alert-rules job compares them (0348), pending values
--      alert nobody.
-- Function rules as 0130: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC, owner pmis_definer.

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('dashboard.evm', '{"enabled": false}'::jsonb,
        'N-129 (3180): the switch of the earned value cost indicators of the dashboard {enabled}. Changed only through admin_set_dashboard_evm.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_dash_evm ON settings;
DROP TRIGGER IF EXISTS b_settings_dash_evm_update ON settings;
DROP TRIGGER IF EXISTS b_settings_dash_evm_delete ON settings;
CREATE TRIGGER b_settings_dash_evm BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'dashboard.evm') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dash_evm_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'dashboard.evm' OR NEW.key = 'dashboard.evm') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dash_evm_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'dashboard.evm') EXECUTE FUNCTION settings_guarded_keys();

-- The setting as stored, sanitised: a missing or malformed value reads as off.
CREATE OR REPLACE FUNCTION dashboard_evm_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en boolean;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'dashboard.evm';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  en := CASE WHEN jsonb_typeof(v -> 'enabled') = 'boolean' THEN (v ->> 'enabled')::boolean ELSE false END;
  RETURN jsonb_build_object('enabled', en);
END $$;

CREATE OR REPLACE FUNCTION dashboard_evm_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.dashboard_evm_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'dashboard.evm';
  RETURN jsonb_build_object(
    'enabled', c -> 'enabled',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('dashboard.evm'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_dashboard_evm(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the cost indicators are switched on.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.evm', '{"enabled": false}'::jsonb,
          'N-129 (3180): the switch of the earned value cost indicators of the dashboard {enabled}. Changed only through admin_set_dashboard_evm.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.evm' FOR UPDATE;
  cur := public.dashboard_evm_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The cost indicators switch already has this state.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.evm';
  res := public.dashboard_evm_state();
  PERFORM public.log_audit_write('dashboard_evm_update', 'setting', 'dashboard.evm',
    jsonb_build_object('enabled', cur -> 'enabled'),
    jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dashboard_evm_cfg()', 'dashboard_evm_state()', 'admin_set_dashboard_evm(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dashboard_evm_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_dashboard_evm(boolean, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION dashboard_evm_cfg() FROM pmis_app;
  END IF;
END $$;

-- The two KPI codes join the KPI catalogue by patching the stored function text (as 0307 does), never by replacing the whole
-- function: a whole replacement would drop an entry another migration added. Idempotent: nothing happens when the codes are there.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"cost_perf_index"' IN def) = 0 THEN
    IF position('{"code":"on_air_vs_target"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the on_air_vs_target KPI was not found'; END IF;
    def := replace(def, '{"code":"on_air_vs_target"',
      '{"code":"cost_perf_index","label_en":"Cost performance index (earned value / actual cost)","label_ar":"مؤشر أداء التكلفة (القيمة المكتسبة / التكلفة الفعلية)","unit":"ratio","direction":"higher","default_green":1,"default_amber":0.9},' || chr(10) ||
      '      {"code":"cost_variance","label_en":"Cost variance (earned value minus actual cost)","label_ar":"انحراف التكلفة (القيمة المكتسبة ناقص التكلفة الفعلية)","unit":"money","direction":"higher","default_green":0,"default_amber":-10000},' || chr(10) ||
      '      {"code":"on_air_vs_target"');
    EXECUTE def;
  END IF;
END $$;
