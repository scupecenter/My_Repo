-- 3071_register_column_width (contract 0.15.3071, registers widening by config): the default width of a register list column is a setting of the column, not a number in the code.
-- Mirror: apps/api/prisma/migrations/3071_register_column_width/migration.sql (kept byte-identical).
--
-- Why: spec docs/specs/registers-widening.md (re-write of #484). Registers widen through Settings: the Columns screen could change a column's name, section, order, visibility and
-- default value but not how wide it opens in the list; every column opened at 150 px until each person dragged it. The width of a column is now one more column setting.
-- What: register_fields gets list_width (integer pixels, 70 to 320, null = the screen default of 150). The register list opens the column at that width; a person's own dragged
-- width (kept per user and screen in the browser) still wins. Nothing else reads it: no record, filter, export, template or import changes.
-- No table, no permission key, no role, no RLS policy. One additive column and one function, owner pmis_definer, EXECUTE to pmis_app (the pattern of admin_reg_field_prefill_set, 0776).
--   admin_reg_field_width_set(register, code, width, reason, version): System Admin or a delegate of fields.edit (calc_require_admin 'fields'), a reason, If-Match; one audit row
--   `register_field_width`. width null clears the setting. rcol_json() reports list_width so the Columns screen and the audit before/after show it.
-- Data reset plan: no new table, so nothing to add.
ALTER TABLE register_fields ADD COLUMN IF NOT EXISTS list_width integer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'register_fields_list_width_range') THEN
    ALTER TABLE register_fields ADD CONSTRAINT register_fields_list_width_range CHECK (list_width IS NULL OR list_width BETWEEN 70 AND 320);
  END IF;
END $$;
COMMENT ON COLUMN register_fields.list_width IS '3071 (registers widening): the width in pixels a list column opens at (70 to 320, null = 150). A person''s own dragged width wins.';

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'import_aliases', to_jsonb(f.import_aliases), 'prefill_from_last', f.prefill_from_last,
    'list_width', f.list_width, 'version', f.version)
$$;

CREATE OR REPLACE FUNCTION admin_reg_field_width_set(p_register text, p_code text, p_width integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  IF p_width IS NOT NULL AND p_width NOT BETWEEN 70 AND 320 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/width', 'invalid', '70 to 320 pixels, or empty for the default.'))));
  END IF;
  old_f := public.rcol_lock(p_register, p_code);
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.'));
  END IF;
  UPDATE public.register_fields x SET list_width = p_width, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_width', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'list_width', f.list_width);
END $$;
ALTER FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_width_set(text, text, integer, text, integer) TO pmis_app;
  END IF;
END $$;
