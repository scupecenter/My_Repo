-- 5100_register_column_width (contract 0.15.5100, SUP-81): the width of a register column is a setting, not code.
-- Mirror: apps/api/prisma/migrations/5100_register_column_width/migration.sql (kept byte-identical).
--
--   Additive. register_fields gets width_px (integer, NULL = the screen default). When set, the register grid starts that column at the width
--   (60 to 600 px); a person's own resized width, saved in this browser or in their table preferences, still wins over it. It changes how a
--   column looks and nothing else: no record, no value, no template and no export column is touched, so no template version is issued.
--   admin_reg_field_width_set(register, code, width_px, reason, version) is the one door (System Admin or a delegate of fields.edit, as
--   admin_reg_field_prefill_set). One audit row per change, with the reason. No role, grant, policy or table access is changed.
ALTER TABLE register_fields ADD COLUMN width_px integer;
ALTER TABLE register_fields ADD CONSTRAINT register_fields_width_px_range CHECK (width_px IS NULL OR width_px BETWEEN 60 AND 600);
COMMENT ON COLUMN register_fields.width_px IS '5100 (SUP-81): starting width of the column in the register grid, 60 to 600 px (NULL = screen default); a person''s own resize wins; display only.';

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'import_aliases', to_jsonb(f.import_aliases), 'prefill_from_last', f.prefill_from_last,
    'width_px', f.width_px, 'version', f.version)
$$;

CREATE OR REPLACE FUNCTION admin_reg_field_width_set(p_register text, p_code text, p_width integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  IF p_width IS NOT NULL AND (p_width < 60 OR p_width > 600) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The width must be between 60 and 600 pixels, or empty for the screen default.'));
  END IF;
  old_f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  UPDATE public.register_fields x SET width_px = p_width, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_width', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'width_px', f.width_px);
END $$;
ALTER FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) TO pmis_app;
  END IF;
END $$;
