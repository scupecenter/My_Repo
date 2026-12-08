-- 1485_global_scan (item 3 of the 2026-12-01 list, contract 0.15.1485). One Scan button in the top bar and scan accepted in the search
-- boxes that already have one; a scanned code resolves against the copy on the device through the shared scanTarget helper (exact match
-- only, so ANT-9 never offers ANT-900). DRAFT: off by default.
-- Mirror: db/sql/1485_global_scan.sql (kept byte-identical).
--
--   1. Setting `scan.everywhere` = {"version": 0, "enabled": false}. While `enabled` is false nothing new shows.
--   2. scan_everywhere_json(): the setting, readable by any signed-in user (a switch, no secret).
--   3. admin_save_scan_everywhere(): System Admin only, reason, step-up, If-Match version, audited.
--   4. The settings key is guarded (settings_guarded_keys): it changes only through admin_save_scan_everywhere.
-- No table, no constraint change, no new permission action. New rights: EXECUTE on the two settings-door functions (the standing rule).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('scan.everywhere', '{"version": 0, "enabled": false}'::jsonb,
        'Global scan: the switch (off by default); one top-bar Scan button and scan in the existing search boxes (see migration 1485).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DROP TRIGGER IF EXISTS b_settings_scan_everywhere ON settings;
DROP TRIGGER IF EXISTS b_settings_scan_everywhere_update ON settings;
DROP TRIGGER IF EXISTS b_settings_scan_everywhere_delete ON settings;
CREATE TRIGGER b_settings_scan_everywhere BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'scan.everywhere') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_scan_everywhere_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'scan.everywhere' OR NEW.key = 'scan.everywhere') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_scan_everywhere_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'scan.everywhere') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION scan_everywhere_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'scan.everywhere');
END $$;

CREATE OR REPLACE FUNCTION admin_save_scan_everywhere(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'scan everywhere: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'scan.everywhere' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'scan.everywhere';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.scan_everywhere_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('scan.everywhere', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled'),
          'Global scan: the switch (off by default); one top-bar Scan button and scan in the existing search boxes (see migration 1485).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.scan_everywhere_json();
  PERFORM public.log_audit_write('scan_everywhere_update', 'setting', 'scan.everywhere', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

GRANT EXECUTE ON FUNCTION scan_everywhere_json() TO pmis_app;
GRANT EXECUTE ON FUNCTION admin_save_scan_everywhere(jsonb, text, integer) TO pmis_app;
