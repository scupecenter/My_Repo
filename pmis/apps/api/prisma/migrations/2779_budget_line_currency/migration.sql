-- 2779_budget_line_currency (contract 0.15.2779, settings review item 19, stage 2b): a currency per budget line, and a Currency column on Invoices and Financial Advances.
-- Mirror: db/sql/2779_budget_line_currency.sql (kept identical).
--
-- 1. A budget line may carry its own `currency` (three capitals); no code = the currency of the budget (finance.budgets.currency, as before). admin_set_finance_budgets() is replaced
--    whole with that one addition (its 0673 text otherwise unchanged); finance_budgets_json() is not touched.
-- 2. Invoices and Financial Advances get one optional text column `currency_code` (in_list false, section Amount / Advance), and their money columns take their code from it (stage 2a,
--    option `currency_field`). Empty = the fixed code of the column (LYD), so every existing record reads as before. Idempotent.
-- No table, no setting key, no permission key, no role. Function replaced: admin_set_finance_budgets(jsonb,text,integer) (owner pmis_definer, EXECUTE to pmis_app as before).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.k, 'currency_code', 'Currency (optional)', 'العملة (اختياري)', 'text', false, false, false, NULL::jsonb, false, v.sec, v.so, NULL
FROM (VALUES ('invoices', 'Amount', 81), ('financial_advances', 'Advance', 55)) v(k, sec, so)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.k)
ON CONFLICT (register_key, code) DO NOTHING;

UPDATE public.register_fields
SET options = COALESCE(options, '{}'::jsonb) || jsonb_build_object('currency_field', 'currency_code')
WHERE field_type = 'number' AND options ->> 'format' = 'currency' AND options ->> 'currency_field' IS NULL
  AND (register_key, code) IN (
    ('invoices', 'amount'),
    ('financial_advances', 'requested_amount'), ('financial_advances', 'approved_amount'), ('financial_advances', 'disbursed_amount'),
    ('financial_advances', 'balance'), ('financial_advances', 'amount'), ('financial_advances', 'returned_amount'))
  AND EXISTS (SELECT 1 FROM public.register_fields c WHERE c.register_key = register_fields.register_key AND c.code = 'currency_code');

SELECT tpl_sync_all();

CREATE OR REPLACE FUNCTION admin_set_finance_budgets(p_budgets jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; k text; ln jsonb; i integer := 0; clean_lines jsonb := '[]'::jsonb; clean jsonb; seen text[] := ARRAY[]::text[];
        sc text; rf text; pl numeric; nt text; lc text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_budgets IS NULL OR jsonb_typeof(p_budgets) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_budgets) LOOP
    IF k NOT IN ('currency', 'lines') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/' || left(k, 40), 'unknown_key', 'Unknown key.')));
    END IF;
  END LOOP;
  IF coalesce(p_budgets ->> 'currency', '') !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/currency', 'invalid', 'A three-letter currency code.')));
  END IF;
  IF jsonb_typeof(p_budgets -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_budgets -> 'lines') > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines', 'invalid', 'A list of up to 500 lines.')));
  END IF;
  FOR ln IN SELECT * FROM jsonb_array_elements(p_budgets -> 'lines') LOOP
    i := i + 1;
    IF jsonb_typeof(ln) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(ln) x WHERE x NOT IN ('scope', 'ref', 'planned', 'note', 'currency')) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i, 'invalid', 'A line takes scope, ref, planned, note and currency.')));
    END IF;
    sc := ln ->> 'scope'; rf := ln ->> 'ref'; nt := nullif(btrim(coalesce(ln ->> 'note', '')), '');
    IF sc IS NULL OR sc NOT IN ('site', 'party') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/scope', 'invalid', 'site or party.')));
    END IF;
    IF rf IS NULL OR rf !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       OR (sc = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites x WHERE x.id = rf::uuid))
       OR (sc = 'party' AND NOT EXISTS (SELECT 1 FROM public.external_parties x WHERE x.id = rf::uuid)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/ref', 'invalid', 'An existing site or contractor.')));
    END IF;
    rf := lower(rf);
    IF (sc || ':' || rf || ':' || coalesce(nullif(btrim(ln ->> 'currency'), ''), '')) = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/ref', 'duplicate', 'One line per site or contractor and currency.')));
    END IF;
    seen := seen || (sc || ':' || rf || ':' || coalesce(nullif(btrim(ln ->> 'currency'), ''), ''));
    IF jsonb_typeof(ln -> 'planned') IS DISTINCT FROM 'number' OR (ln ->> 'planned')::numeric < 0 OR (ln ->> 'planned')::numeric > 1000000000000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/planned', 'out_of_range', 'A number from 0 to 1e12.')));
    END IF;
    lc := nullif(btrim(coalesce(ln ->> 'currency', '')), '');
    IF ln ? 'currency' AND jsonb_typeof(ln -> 'currency') NOT IN ('string', 'null') OR (lc IS NOT NULL AND lc !~ '^[A-Z]{3}$') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/currency', 'invalid', 'A three-letter currency code.')));
    END IF;
    pl := round((ln ->> 'planned')::numeric, 2);
    IF nt IS NOT NULL AND char_length(nt) > 200 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/note', 'too_long', 'Up to 200 characters.')));
    END IF;
    clean_lines := clean_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('scope', sc, 'ref', rf, 'planned', pl, 'note', nt, 'currency', lc)));
  END LOOP;
  clean := jsonb_build_object('currency', p_budgets ->> 'currency', 'lines', clean_lines);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('finance.budgets', clean, 'Planned budgets per site and per contractor or supplier (0673).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'finance.budgets' FOR UPDATE;
  cur := public.finance_budgets_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'budgets') = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The budgets are already these.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'finance.budgets';
  res := public.finance_budgets_json();
  PERFORM public.log_audit_write('finance_budgets_update', 'setting', 'finance.budgets',
    jsonb_build_object('budgets', cur -> 'budgets', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('budgets', res -> 'budgets', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_set_finance_budgets(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_set_finance_budgets(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_set_finance_budgets(jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_finance_budgets(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
