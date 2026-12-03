-- 0673_budget_cost: planned budgets per site and per contractor/supplier, for the planned versus actual cost view (Ahmed-approved item, contract 0.15.673).
-- Mirror: db/sql/672_budget_cost.sql (kept identical to prisma/migrations/0673_budget_cost/migration.sql).
--
--   1. What is added. One setting, `finance.budgets`, and its two doors: finance_budgets_json() (read, every signed-in user; the planned amounts are
--      shown by the API only to a setting editor or a reader of the Invoices register) and admin_set_finance_budgets() (System Admin or an all-regions
--      delegate of `settings` edit, a reason, If-Match, audited as finance_budgets_update with before and after). The key is guarded against direct
--      writes like contractors.performance (0180).
--   2. What it holds. {"currency": "LYD", "lines": [{"scope": "site" | "party", "ref": "<site or external party id>", "planned": n, "note": "..."}]}.
--      Up to 500 lines, one per scope and ref, planned from 0 to 1e12, a site or party that exists, a note up to 200 characters.
--   3. Nothing else. The actual cost is computed by the API from the Invoices register (amount, not cancelled; by the site of the invoice and by its
--      supplier company `supplier_party_id`, read only: no invoice trigger, no invoice field and no register right is touched). No table, so no
--      reset-plan change; no grant, role or permission is widened; nothing is deleted.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('finance.budgets', '{"currency": "LYD", "lines": []}'::json,
        'Planned budgets per site and per contractor or supplier (0673). Changed in Settings, Finance, Budgets.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION finance_budgets_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'finance.budgets';
  RETURN jsonb_build_object('budgets', coalesce(s.value::jsonb, '{"currency": "LYD", "lines": []}'::jsonb),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('finance.budgets'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_finance_budgets(p_budgets jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; k text; ln jsonb; i integer := 0; clean_lines jsonb := '[]'::jsonb; clean jsonb; seen text[] := ARRAY[]::text[];
        sc text; rf text; pl numeric; nt text;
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
    IF jsonb_typeof(ln) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(ln) x WHERE x NOT IN ('scope', 'ref', 'planned', 'note')) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i, 'invalid', 'A line takes scope, ref, planned and note.')));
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
    IF (sc || ':' || rf) = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/ref', 'duplicate', 'One line per site or contractor.')));
    END IF;
    seen := seen || (sc || ':' || rf);
    IF jsonb_typeof(ln -> 'planned') IS DISTINCT FROM 'number' OR (ln ->> 'planned')::numeric < 0 OR (ln ->> 'planned')::numeric > 1000000000000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/planned', 'out_of_range', 'A number from 0 to 1e12.')));
    END IF;
    pl := round((ln ->> 'planned')::numeric, 2);
    IF nt IS NOT NULL AND char_length(nt) > 200 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/budgets/lines/' || i || '/note', 'too_long', 'Up to 200 characters.')));
    END IF;
    clean_lines := clean_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('scope', sc, 'ref', rf, 'planned', pl, 'note', nt)));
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

DROP TRIGGER IF EXISTS b_settings_finance_budgets ON settings;
DROP TRIGGER IF EXISTS b_settings_finance_budgets_update ON settings;
DROP TRIGGER IF EXISTS b_settings_finance_budgets_delete ON settings;
CREATE TRIGGER b_settings_finance_budgets BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'finance.budgets') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_finance_budgets_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'finance.budgets' OR NEW.key = 'finance.budgets') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_finance_budgets_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'finance.budgets') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['finance_budgets_json()', 'admin_set_finance_budgets(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION finance_budgets_json(), admin_set_finance_budgets(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
