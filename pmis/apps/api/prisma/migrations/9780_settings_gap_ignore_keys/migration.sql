-- 9780_settings_gap_ignore_keys (SET-KEYS-5): logs.field_changes.ignore_keys gains an editor. This migration adds the audited door
--   admin_set_field_changes_ignore_keys (admin.settings edit for all regions and a reason; the API adds a step-up, like the
--   audit-visibility keys of migration 9436) and guards the key against direct writes. The key holds the field names the field-change
--   trigger never logs (technical keys; a * matches any characters, migration 0044). invitations.expiry_hours is NOT here: the
--   System values stack owns it (audit doc docs/spec/settings-editable-values-audit.md).
CREATE OR REPLACE FUNCTION admin_set_field_changes_ignore_keys(p_keys jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.settings_str_array_ok(p_keys) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'invalid', 'A list of non-empty key names (at most 500, each up to 200 characters).')));
  END IF;
  IF jsonb_array_length(p_keys) > 500
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_keys) x WHERE char_length(x) > 200) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'invalid', 'A list of non-empty key names (at most 500, each up to 200 characters).')));
  END IF;
  before_ := public.calc_setting('logs.field_changes.ignore_keys', '[]'::jsonb);
  UPDATE public.settings SET value = p_keys, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'logs.field_changes.ignore_keys';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'logs.field_changes.ignore_keys', jsonb_build_object('value', before_), jsonb_build_object('value', p_keys), btrim(p_reason));
  RETURN jsonb_build_object('items', p_keys);
END $$;

-- The key changes only through the door (settings_guarded_keys), like the keys of migration 9436.
CREATE TRIGGER b_settings_ignorekeys_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key IN ('logs.field_changes.ignore_keys')) EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ignorekeys_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('logs.field_changes.ignore_keys') OR NEW.key IN ('logs.field_changes.ignore_keys'))
  EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ignorekeys_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('logs.field_changes.ignore_keys')) EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_set_field_changes_ignore_keys(jsonb, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_set_field_changes_ignore_keys(jsonb, text) TO pmis_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_gap_ignore_keys_applied', 'workflow', NULL,
        jsonb_build_object('settings_gap_ignore_keys', 'audited door and guarded key for logs.field_changes.ignore_keys (SET-KEYS-5)'),
        'Settings editable-values audit: an editor for the field-change ignore keys (migration 9780).');
