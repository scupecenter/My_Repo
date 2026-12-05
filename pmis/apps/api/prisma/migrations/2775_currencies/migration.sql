-- 2775_currencies (contract 0.15.2775, settings review item 19, stage 1): the list of currencies and the base currency, one setting with an editor.
-- Mirror: db/sql/2775_currencies.sql (kept identical to prisma/migrations/2775_currencies/migration.sql).
--
-- Why: money was shown as LYD only. Project equipment is bought in foreign currency, so the organisation needs a list it chooses from: code, symbol, decimals, active, and a base currency.
-- The setting org.currencies = {"base": "LYD", "list": [{code, symbol, decimals, active, symbol_after}]}. The default is LYD (3 decimals, base), USD and EUR (2 decimals); an admin edits it.
-- Display only at this stage: stored amounts are unchanged and nothing is converted (rates come in a later stage). The shared formatter (fmtMoney) reads this list.
-- No table, no permission key, no role. Two functions, owner pmis_definer, EXECUTE to pmis_app.
--   1. currencies_json(): any signed-in user. The setting merged over the default, version (seconds of the last change, 0 when never changed), updated_at.
--   2. admin_save_currencies(currencies, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `currencies_update`.
-- Rules: 1 to 30 currencies, code three capital letters and unique, decimals 0 to 3, symbol up to 8 characters (empty = the mark the language gives), the base is in the list and active.

-- The setting is guarded like 0294 and 1497: a direct write to org.currencies is refused, it changes only through admin_save_currencies (admin, reason, audited).
DROP TRIGGER IF EXISTS b_settings_org_currencies ON settings;
DROP TRIGGER IF EXISTS b_settings_org_currencies_update ON settings;
DROP TRIGGER IF EXISTS b_settings_org_currencies_delete ON settings;
CREATE TRIGGER b_settings_org_currencies BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'org.currencies') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_org_currencies_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'org.currencies' OR NEW.key = 'org.currencies') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_org_currencies_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'org.currencies') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION currencies_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
  d jsonb := '{"base": "LYD", "list": [{"code": "LYD", "symbol": "", "decimals": 3, "active": true, "symbol_after": false}, {"code": "USD", "symbol": "", "decimals": 2, "active": true, "symbol_after": false}, {"code": "EUR", "symbol": "", "decimals": 2, "active": true, "symbol_after": false}]}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'org.currencies';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_currencies(p_currencies jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; item jsonb; i int := 0; seen text[] := ARRAY[]::text[]; code text; dec_txt text; base text; clean jsonb := '[]'::jsonb; base_ok boolean := false; lst jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('org.currencies', '{}'::jsonb, 'Settings review item 19: the currencies (code, symbol, decimals, active) and the base currency. Display only.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'org.currencies' FOR UPDATE;
  cur := public.currencies_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_currencies IS NULL OR jsonb_typeof(p_currencies) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    base := p_currencies ->> 'base';
    lst := p_currencies -> 'list';
    IF jsonb_typeof(lst) IS DISTINCT FROM 'array' OR jsonb_array_length(lst) NOT BETWEEN 1 AND 30 THEN
      errs := errs || public.reg_err_item('/list', 'invalid', '1 to 30 currencies.');
    ELSE
      FOR item IN SELECT * FROM jsonb_array_elements(lst) LOOP
        code := item ->> 'code';
        IF code IS NULL OR code !~ '^[A-Z]{3}$' THEN errs := errs || public.reg_err_item('/list/' || i || '/code', 'invalid', 'Three capital letters.');
        ELSIF code = ANY (seen) THEN errs := errs || public.reg_err_item('/list/' || i || '/code', 'duplicate', 'Listed twice.');
        ELSE seen := seen || code; END IF;
        dec_txt := item ->> 'decimals';
        IF jsonb_typeof(item -> 'decimals') IS DISTINCT FROM 'number' OR dec_txt !~ '^[0-3]$' THEN errs := errs || public.reg_err_item('/list/' || i || '/decimals', 'invalid', '0 to 3.'); END IF;
        IF jsonb_typeof(item -> 'symbol') IS DISTINCT FROM 'string' OR char_length(item ->> 'symbol') > 8 THEN errs := errs || public.reg_err_item('/list/' || i || '/symbol', 'invalid', 'Up to 8 characters.'); END IF;
        IF jsonb_typeof(item -> 'active') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/list/' || i || '/active', 'invalid', 'true or false.'); END IF;
        IF jsonb_typeof(item -> 'symbol_after') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/list/' || i || '/symbol_after', 'invalid', 'true or false.'); END IF;
        IF code = base AND (item ->> 'active') = 'true' THEN base_ok := true; END IF;
        clean := clean || jsonb_build_array(jsonb_build_object('code', code, 'symbol', item ->> 'symbol', 'decimals', (item ->> 'decimals')::int, 'active', (item ->> 'active')::boolean, 'symbol_after', (item ->> 'symbol_after')::boolean));
        i := i + 1;
      END LOOP;
      IF NOT base_ok THEN errs := errs || public.reg_err_item('/base', 'invalid', 'The base currency must be in the list and active.'); END IF;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  UPDATE public.settings SET value = jsonb_build_object('base', base, 'list', clean), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'org.currencies';
  PERFORM public.log_audit_write('currencies_update', 'setting', 'org.currencies', cur - 'version' - 'updated_at', public.currencies_json() - 'version' - 'updated_at', btrim(p_reason));
  RETURN public.currencies_json();
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['currencies_json()', 'admin_save_currencies(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
