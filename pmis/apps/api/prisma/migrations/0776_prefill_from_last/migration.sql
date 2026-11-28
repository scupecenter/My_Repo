-- 0776_prefill_from_last: fill the stable columns of a new record from the site's latest record (B3, owner approval 2026-11-26).
-- Mirror: db/sql/775_prefill_from_last.sql (kept identical to prisma/migrations/0776_prefill_from_last/migration.sql).
--
--   Additive. register_fields gets prefill_from_last (boolean, false = off). The register form prefills a flagged column from the latest record of the
--   chosen site on a NEW record and shows it as prefilled; it is a convenience of the screen only: the server never fills it in by itself (a template
--   import, an API call or a record saved without the column stay as sent). The flag is seeded on the team columns (external_team); the contractor of the
--   record (external_party_id) follows the same rule on the registers whose form picks it, and is not a register_fields row.
--   admin_reg_field_prefill_set(register, code, enabled, reason, version) is the one door (System Admin or a delegate of fields.edit, as
--   admin_reg_field_default_set). Setting the flag never changes a record and never issues a template version. No permission is widened.
ALTER TABLE register_fields ADD COLUMN prefill_from_last boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN register_fields.prefill_from_last IS '0776 (B3): prefilled on a new record from the latest record of the chosen site (false = off); never applied by the server.';

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'import_aliases', to_jsonb(f.import_aliases), 'prefill_from_last', f.prefill_from_last, 'version', f.version)
$$;

CREATE OR REPLACE FUNCTION admin_reg_field_prefill_set(p_register text, p_code text, p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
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
  UPDATE public.register_fields x SET prefill_from_last = p_enabled, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO f;
  PERFORM public.log_audit_write('register_field_prefill', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(f), p_reason);
  RETURN jsonb_build_object('code', f.code, 'version', f.version, 'prefill_from_last', f.prefill_from_last);
END $$;
ALTER FUNCTION admin_reg_field_prefill_set(text, text, boolean, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_prefill_set(text, text, boolean, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_prefill_set(text, text, boolean, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reg_field_prefill_set(text, text, boolean, text, integer) TO pmis_app;
  END IF;
END $$;

-- the team columns are stable per site (B3); an admin flags or unflags any column in Settings > Register columns
UPDATE register_fields SET prefill_from_last = true WHERE field_type = 'external_team';
