-- 2777_register_currency_field (contract 0.15.2777, settings review item 19, stage 2a): a currency column can take its currency code from another column of the same register, row by row.
-- Mirror: db/sql/2777_register_currency_field.sql (kept identical).
--
-- Why: 0956 gives a currency column one code for every row. With several currencies (stage 1, org.currencies) an invoice or an advance needs its own code. Reuse: the code is an ordinary
-- column the admin already knows how to add (a list or text column named Currency); the money column names it in its options as `currency_field`. The record validator is not touched,
-- the amount stays a plain number, nothing is converted. A row whose code column is empty (or not a listed currency) shows the fixed `currency` of the column, else the base currency.
-- No table, no setting, no permission key, no role. Functions: rcol_json() patched in place; admin_reg_field_save() wrapped again (the 0956 body is kept under admin_reg_field_save_cur).

DO $$
DECLARE def text; marker text := '''version'', f.version)';
BEGIN
  def := pg_get_functiondef('public.rcol_json(public.register_fields)'::regprocedure);
  IF position('''currency_field''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_json() has no version key to patch'; END IF;
    EXECUTE replace(def, marker, marker || E'\n    || CASE WHEN f.field_type = ''number'' AND jsonb_typeof(f.options) = ''object'' AND f.options ->> ''format'' = ''currency'' AND f.options ->> ''currency_field'' IS NOT NULL\n            THEN jsonb_build_object(''currency_field'', f.options ->> ''currency_field'') ELSE ''{}''::jsonb END');
  END IF;
END $$;

-- The 0956 wrapper keeps its body under a new name; the new door handles `currency_field` and hands everything else on.
ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) RENAME TO admin_reg_field_save_cur;
CREATE OR REPLACE FUNCTION admin_reg_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL,
                                                 p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old_f public.register_fields%ROWTYPE; new_f public.register_fields%ROWTYPE; cf text; inner_patch jsonb; res jsonb; ok boolean;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR NOT (p_patch ? 'currency_field') THEN
    RETURN public.admin_reg_field_save_cur(p_register, p_code, p_create, p_patch, p_reason, p_version, p_confirm_conversion);
  END IF;
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  IF jsonb_typeof(p_patch -> 'currency_field') NOT IN ('string', 'null') THEN
    PERFORM public.rcol_err('/currency_field', 'invalid', 'The code of a column of this register, or null.');
  END IF;
  cf := p_patch ->> 'currency_field';
  IF cf IS NOT NULL AND (cf = p_code OR NOT EXISTS (
       SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = cf AND x.is_active
          AND x.field_type IN ('text', 'list', 'list_code') AND NOT (x.field_type = 'list_code' AND coalesce((x.options ->> 'multiple')::boolean, false)))) THEN
    PERFORM public.rcol_err('/currency_field', 'invalid', 'An active text or list column of this register, other than this one.');
  END IF;
  inner_patch := p_patch - 'currency_field';
  IF p_create THEN
    IF p_patch ->> 'field_type' IS DISTINCT FROM 'currency' THEN PERFORM public.rcol_err('/currency_field', 'invalid', 'Only a currency column takes its currency from a column.'); END IF;
    res := public.admin_reg_field_save_cur(p_register, p_code, true, inner_patch, p_reason, NULL, false);
    IF cf IS NOT NULL THEN
      UPDATE public.register_fields x SET options = x.options || jsonb_build_object('currency_field', cf) WHERE x.register_key = p_register AND x.code = p_code;
    END IF;
    RETURN res;
  END IF;
  old_f := public.rcol_lock(p_register, p_code);
  ok := public.rcol_eff_type(old_f.field_type, old_f.options) = 'currency' OR p_patch ->> 'field_type' = 'currency';
  IF NOT ok THEN PERFORM public.rcol_err('/currency_field', 'invalid', 'Only a currency column takes its currency from a column.'); END IF;
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  IF inner_patch - 'reason' = '{}'::jsonb THEN
    UPDATE public.register_fields x SET options = CASE WHEN cf IS NULL THEN x.options - 'currency_field' ELSE x.options || jsonb_build_object('currency_field', cf) END, version = x.version + 1
     WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO new_f;
    PERFORM public.log_audit_write('register_field_update', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(new_f), p_reason);
    RETURN jsonb_build_object('code', new_f.code, 'version', new_f.version, 'converted', 0, 'records_missing_value', NULL);
  END IF;
  res := public.admin_reg_field_save_cur(p_register, p_code, false, inner_patch, p_reason, p_version, p_confirm_conversion);
  UPDATE public.register_fields x SET options = CASE WHEN cf IS NULL THEN x.options - 'currency_field' ELSE x.options || jsonb_build_object('currency_field', cf) END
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
    EXECUTE 'REVOKE ALL ON FUNCTION admin_reg_field_save_cur(text,text,boolean,jsonb,text,integer,boolean) FROM pmis_app';
  END IF;
END $$;
