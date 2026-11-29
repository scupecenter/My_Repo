-- 0956_register_currency_code: a currency code per currency column (decision 5 item 2, owner approval 2026-11-29), set in Settings > Register columns.
-- Mirror: db/sql/955_register_currency_code.sql (kept identical to prisma/migrations/0956_register_currency_code/migration.sql).
--
--   A currency column (a number with the format `currency`) can name its currency as a three-letter ISO code (USD, LYD, EUR), kept in its options as `currency`.
--   The code is a label the API returns for screens and exports: values stay plain numbers, nothing is converted. No code = as before. Settable on create and on edit; null clears it.
--   Additive: no new table, no permission or grant change. admin_reg_field_save (the 0955 wrapper) takes the new key `currency` and hands the rest on unchanged;
--   rcol_json returns `currency` for a currency column that has one.

CREATE OR REPLACE FUNCTION rcol_json(f public.register_fields) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'type', public.rcol_eff_type(f.field_type, f.options), 'required', f.required,
    'list_catalogue', f.list_catalogue, 'section', f.section, 'sort_order', f.sort_order, 'in_list', f.in_list, 'in_filter', f.in_filter, 'in_template', f.in_template,
    'in_export', f.in_export, 'is_active', f.is_active, 'is_system', f.is_system, 'default_value', f.default_value, 'version', f.version)
    || CASE WHEN f.field_type = 'text' AND jsonb_typeof(f.options) = 'object' AND f.options ->> 'format' = 'auto_number'
            THEN jsonb_build_object('auto_number', f.options - 'format') ELSE '{}'::jsonb END
    || CASE WHEN f.field_type = 'number' AND jsonb_typeof(f.options) = 'object' AND f.options ->> 'format' = 'currency' AND f.options ->> 'currency' IS NOT NULL
            THEN jsonb_build_object('currency', f.options ->> 'currency') ELSE '{}'::jsonb END
$$;

-- The 0955 wrapper keeps its body under a new name; the new door handles `currency` and hands everything else on.
ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) RENAME TO admin_reg_field_save_auto;
CREATE OR REPLACE FUNCTION admin_reg_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL,
                                                 p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old_f public.register_fields%ROWTYPE; new_f public.register_fields%ROWTYPE; cur text; inner_patch jsonb; res jsonb; ok boolean;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR NOT (p_patch ? 'currency') THEN
    RETURN public.admin_reg_field_save_auto(p_register, p_code, p_create, p_patch, p_reason, p_version, p_confirm_conversion);
  END IF;
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  IF jsonb_typeof(p_patch -> 'currency') NOT IN ('string', 'null') OR (jsonb_typeof(p_patch -> 'currency') = 'string' AND p_patch ->> 'currency' !~ '^[A-Z]{3}$') THEN
    PERFORM public.rcol_err('/currency', 'invalid', 'A three-letter currency code in capitals, such as USD or LYD.');
  END IF;
  cur := p_patch ->> 'currency';
  inner_patch := p_patch - 'currency';
  IF p_create THEN
    IF p_patch ->> 'field_type' IS DISTINCT FROM 'currency' THEN PERFORM public.rcol_err('/currency', 'invalid', 'Only a currency column has a currency code.'); END IF;
    res := public.admin_reg_field_save_auto(p_register, p_code, true, inner_patch, p_reason, NULL, false);
    IF cur IS NOT NULL THEN
      UPDATE public.register_fields x SET options = x.options || jsonb_build_object('currency', cur) WHERE x.register_key = p_register AND x.code = p_code;
    END IF;
    RETURN res;
  END IF;
  old_f := public.rcol_lock(p_register, p_code);
  ok := public.rcol_eff_type(old_f.field_type, old_f.options) = 'currency' OR p_patch ->> 'field_type' = 'currency';
  IF NOT ok THEN PERFORM public.rcol_err('/currency', 'invalid', 'Only a currency column has a currency code.'); END IF;
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF inner_patch - 'reason' = '{}'::jsonb THEN
    UPDATE public.register_fields x SET options = CASE WHEN cur IS NULL THEN x.options - 'currency' ELSE x.options || jsonb_build_object('currency', cur) END, version = x.version + 1
     WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO new_f;
    PERFORM public.log_audit_write('register_field_update', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(new_f), p_reason);
    RETURN jsonb_build_object('code', new_f.code, 'version', new_f.version, 'converted', 0, 'records_missing_value', NULL);
  END IF;
  res := public.admin_reg_field_save_auto(p_register, p_code, false, inner_patch, p_reason, p_version, p_confirm_conversion);
  UPDATE public.register_fields x SET options = CASE WHEN cur IS NULL THEN x.options - 'currency' ELSE x.options || jsonb_build_object('currency', cur) END
   WHERE x.register_key = p_register AND x.code = p_code;
  RETURN res;
END $$;

ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_reg_field_save(text,text,boolean,jsonb,text,integer,boolean) TO pmis_app';
    EXECUTE 'REVOKE ALL ON FUNCTION admin_reg_field_save_auto(text,text,boolean,jsonb,text,integer,boolean) FROM pmis_app';
  END IF;
END $$;
