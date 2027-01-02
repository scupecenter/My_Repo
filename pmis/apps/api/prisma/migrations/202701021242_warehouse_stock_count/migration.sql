-- 202701021242_warehouse_stock_count (WH-1, contract 0.15.1461). Stock count of the warehouse: the variance posts as an ordinary adjustment with a reason and the existing
-- approval chain. DRAFT: off by default.
-- Mirror: db/sql/202701021242_warehouse_stock_count.sql (kept byte-identical).
--
--   1. Setting `warehouse.stock_count` = {"version": 0, "enabled": false}. While `enabled` is false the Stock tab shows no count button. The count itself is an ordinary
--      adjustment movement (record_type 'adj'), so the document number, the approval chain and the stock update are unchanged; this migration adds only the switch.
--   2. wh_stock_count_json(): the setting, readable by any signed-in user (a switch, no secret).
--   3. admin_save_wh_stock_count(): System Admin only, reason, step-up, If-Match version, audited.
--   4. The settings key is guarded (settings_guarded_keys): it changes only through admin_save_wh_stock_count.
-- No table, no constraint, no permission change. The only new rights are EXECUTE on the two new functions for the application role.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.stock_count', '{"version": 0, "enabled": false}'::jsonb,
        'Stock count: the switch (off by default); the variance posts as an ordinary adjustment (see migration 1461).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

DROP TRIGGER IF EXISTS b_settings_wh_stock_count ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_stock_count_update ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_stock_count_delete ON settings;
CREATE TRIGGER b_settings_wh_stock_count BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.stock_count') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_stock_count_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.stock_count' OR NEW.key = 'warehouse.stock_count') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_stock_count_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.stock_count') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION wh_stock_count_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'warehouse.stock_count');
END $$;

CREATE OR REPLACE FUNCTION admin_save_wh_stock_count(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'stock count: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.stock_count' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'warehouse.stock_count';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.wh_stock_count_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('warehouse.stock_count', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled'),
          'Stock count: the switch (off by default); the variance posts as an ordinary adjustment (see migration 1461).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.wh_stock_count_json();
  PERFORM public.log_audit_write('wh_stock_count_update', 'setting', 'warehouse.stock_count', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_stock_count_json()', 'admin_save_wh_stock_count(jsonb, text, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION wh_stock_count_json(), admin_save_wh_stock_count(jsonb, text, integer) TO sham_app;
  END IF;
END $$;
