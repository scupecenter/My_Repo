-- 3816_register_column_width: the default display width of a register column is a setting (SUP-81, registers widening by config).
-- Mirror: db/sql/3816_register_column_width.sql (kept identical to prisma/migrations/3816_register_column_width/migration.sql).
--
--   Additive. register_fields gets display_width (integer px, NULL = the table default). The register table uses it as the default width of the column;
--   a per-user saved view still overrides it. Setting it never changes a record and never issues a template version.
--   admin_reg_field_width_set(register, code, width, reason, version) is the one door (System Admin or a delegate of fields.edit, as
--   admin_reg_field_prefill_set of 0776): a width of NULL clears the override, a value is 40..1200 px. No permission is widened.
ALTER TABLE register_fields ADD COLUMN display_width integer;
COMMENT ON COLUMN register_fields.display_width IS '3816 (SUP-81): the default display width of the column in the register table (px, NULL = the table default); a saved view still overrides it.';
ALTER TABLE register_fields ADD CONSTRAINT register_fields_display_width_check CHECK (display_width IS NULL OR display_width BETWEEN 40 AND 1200);

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'import_aliases', to_jsonb(f.import_aliases), 'prefill_from_last', f.prefill_from_last,
    'display_width', f.display_width, 'version', f.version)
$$;

CREATE OR REPLACE FUNCTION admin_reg_field_width_set(p_register text, p_code text, p_width integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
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
  IF p_width IS NOT NULL AND (p_width < 40 OR p_width > 1200) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The width is 40 to 1200 px, or empty for the table default.'));
  END IF;
  UPDATE public.register_fields x SET display_width = p_width, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_width', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'display_width', f.display_width);
END $$;
ALTER FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) TO pmis_app;
  END IF;
END $$;
