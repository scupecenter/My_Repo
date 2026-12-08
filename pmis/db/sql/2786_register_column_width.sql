-- 2786_register_column_width (registers widening by config, R9-BUILD-1838): the list width of a register column is a setting.
-- Mirror: apps/api/prisma/migrations/2786_register_column_width/migration.sql (kept identical to db/sql/2786_register_column_width.sql).
--
--   Additive. register_fields gets list_width (integer pixels 80 to 600, NULL = the screen default of 150). The register list uses it as the starting width of the
--   column; a width a person dragged on their own screen still wins (their local column preference). Nothing about the records changes.
--   admin_reg_field_width_set(register, code, width, reason, version) is the one door (System Admin or a delegate of fields.edit, as admin_reg_field_prefill_set).
--   Audited as register_field_width with the before and after of the column. No new table, permission key, role or grant widening.
ALTER TABLE register_fields ADD COLUMN IF NOT EXISTS list_width integer CHECK (list_width IS NULL OR list_width BETWEEN 80 AND 600);
COMMENT ON COLUMN register_fields.list_width IS '2786: starting width in pixels of the column in the register list (NULL = 150); a width dragged on a screen still wins.';

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'import_aliases', to_jsonb(f.import_aliases), 'prefill_from_last', f.prefill_from_last, 'list_width', f.list_width, 'version', f.version)
$$;

CREATE OR REPLACE FUNCTION admin_reg_field_width_set(p_register text, p_code text, p_width integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_f public.register_fields%ROWTYPE; f public.register_fields%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_width IS NOT NULL AND p_width NOT BETWEEN 80 AND 600 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/width', 'invalid', 'A whole number of pixels from 80 to 600, or empty for the default.')));
  END IF;
  PERFORM public.rcol_need_register(p_register);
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
