-- 1449_qr_labels (ENG-5, contract 0.15.1449). Printable QR labels for tools / equipment (register records) and warehouse items, and scan-to-open. DRAFT: off by default.
-- Mirror: db/sql/1449_qr_labels.sql (kept byte-identical).
--
--   1. Setting `qr.labels` = {"version": 0, "enabled": false, "register_keys": ["tools_equipment"], "warehouse_items": true, "show_names": true, "size": "medium"}.
--      While `enabled` is false the screens show no label button and no scan-to-open. The label is drawn in the browser: nothing is stored or sent, and the code is the
--      ordinary page address of the record, so a scan gives exactly the rights the person already has (no token, no new door).
--   2. qr_labels_json(): the setting, readable by any signed-in user (a switch and display choices, no secret).
--   3. admin_save_qr_labels(): System Admin only, reason, step-up, If-Match version, audited. register_keys must be existing registers (at most 20).
--   4. The settings key is guarded (settings_guarded_keys): it changes only through admin_save_qr_labels.
-- No table. The only new rights are EXECUTE on the two new functions for the application role. No existing role, row-level rule or grant changes.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('qr.labels', '{"version": 0, "enabled": false, "register_keys": ["tools_equipment"], "warehouse_items": true, "show_names": true, "size": "medium"}'::jsonb,
        'Printable QR labels and scan-to-open: the switch (off by default) and the display choices (see migration 1449).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DROP TRIGGER IF EXISTS b_settings_qr_labels ON settings;
DROP TRIGGER IF EXISTS b_settings_qr_labels_update ON settings;
DROP TRIGGER IF EXISTS b_settings_qr_labels_delete ON settings;
CREATE TRIGGER b_settings_qr_labels BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'qr.labels') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_qr_labels_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'qr.labels' OR NEW.key = 'qr.labels') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_qr_labels_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'qr.labels') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION qr_labels_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'register_keys', coalesce(s.value -> 'register_keys', '[]'::jsonb),
    'warehouse_items', coalesce((s.value ->> 'warehouse_items')::boolean, true),
    'show_names', coalesce((s.value ->> 'show_names')::boolean, true),
    'size', coalesce(s.value ->> 'size', 'medium'),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'qr.labels');
END $$;

CREATE OR REPLACE FUNCTION admin_save_qr_labels(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; r jsonb; i int := 0; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'qr labels: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'qr.labels' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'qr.labels';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'register_keys', 'warehouse_items', 'show_names', 'size') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'warehouse_items') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/warehouse_items', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'show_names') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/show_names', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'size') IS DISTINCT FROM 'string' OR (p_config ->> 'size') NOT IN ('small', 'medium', 'large') THEN errs := errs || public.reg_err_item('/size', 'invalid', 'small, medium or large.'); END IF;
  IF jsonb_typeof(p_config -> 'register_keys') IS DISTINCT FROM 'array' OR jsonb_array_length(p_config -> 'register_keys') > 20 THEN errs := errs || public.reg_err_item('/register_keys', 'invalid', 'A list of up to 20 registers.');
  ELSE
    FOR r IN SELECT * FROM jsonb_array_elements(p_config -> 'register_keys') LOOP
      IF jsonb_typeof(r) <> 'string' OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = (r #>> '{}')) THEN errs := errs || public.reg_err_item('/register_keys/' || i, 'unknown_register', 'Not a register.'); END IF;
      i := i + 1;
    END LOOP;
    IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_config -> 'register_keys') x) <> jsonb_array_length(p_config -> 'register_keys') THEN errs := errs || public.reg_err_item('/register_keys', 'duplicate', 'A register is listed twice.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.qr_labels_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('qr.labels', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled', 'register_keys', p_config -> 'register_keys', 'warehouse_items', p_config -> 'warehouse_items',
          'show_names', p_config -> 'show_names', 'size', p_config -> 'size'),
          'Printable QR labels and scan-to-open: the switch (off by default) and the display choices (see migration 1449).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.qr_labels_json();
  PERFORM public.log_audit_write('qr_labels_update', 'setting', 'qr.labels', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['qr_labels_json()', 'admin_save_qr_labels(jsonb, text, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION qr_labels_json(), admin_save_qr_labels(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
