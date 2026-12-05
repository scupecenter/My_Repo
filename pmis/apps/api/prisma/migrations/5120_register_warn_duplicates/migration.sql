-- 5120_register_warn_duplicates: which number columns warn about a duplicate becomes a setting of the column (C3-19).
-- Mirror: prisma/migrations/5120_register_warn_duplicates/migration.sql (kept identical to db/sql/5120_register_warn_duplicates.sql).
--
--   Additive. register_fields gets warn_duplicates (boolean, false = off). A flagged text column shows a soft note on the record form, and on the saved record,
--   when another current record of the same register already holds the same value (trimmed, case-insensitive). The warning never blocks a save; nothing
--   else changes. Until now the list was fixed in code (Procurement PR No. and PO / WO No., GECOL PR No.); the same three columns are seeded on, so nothing
--   changes for them, and the numbers that identify one thing are seeded on too: the GECOL meter, the vehicle plate, the equipment number and serial number
--   of Tools & Equipment, and the invoice number of Invoices. An admin switches any text column on or off in Settings > Register columns.
--   admin_reg_field_warn_duplicates_set(register, code, enabled, reason, version) is the one door (System Admin or a delegate of fields.edit, as
--   admin_reg_field_prefill_set). Setting the flag never changes a record. No permission is widened.
ALTER TABLE register_fields ADD COLUMN warn_duplicates boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN register_fields.warn_duplicates IS '5120 (C3-19): warn on the form and on the record when another current record of the register holds the same value (false = off); warn only, never blocks.';

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'import_aliases', to_jsonb(f.import_aliases), 'prefill_from_last', f.prefill_from_last, 'warn_duplicates', f.warn_duplicates, 'version', f.version)
$$;

CREATE OR REPLACE FUNCTION admin_reg_field_warn_duplicates_set(p_register text, p_code text, p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  old_f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  IF p_enabled AND public.rcol_eff_type(old_f.field_type, old_f.options) <> 'text' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'Only a text column can warn about a duplicate.')));
  END IF;
  UPDATE public.register_fields x SET warn_duplicates = p_enabled, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_warn_duplicates', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'warn_duplicates', f.warn_duplicates);
END $$;
ALTER FUNCTION admin_reg_field_warn_duplicates_set(text, text, boolean, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_warn_duplicates_set(text, text, boolean, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_warn_duplicates_set(text, text, boolean, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_warn_duplicates_set(text, text, boolean, text, integer) TO pmis_app;
  END IF;
END $$;

-- the numbers B2 already warned about stay on; the numbers that identify one thing are added (a text column only)
UPDATE register_fields SET warn_duplicates = true
 WHERE field_type = 'text'
   AND (register_key, code) IN (('procurement', 'pr_no'), ('procurement', 'po_wo_no'), ('gecol', 'pr_no'), ('gecol', 'meter_no'), ('car_dispatcher', 'plate_no'),
        ('tools_equipment', 'equipment_no'), ('tools_equipment', 'serial_no'), ('invoices', 'invoice_no'));
