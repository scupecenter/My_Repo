-- 2779_org_currency (contract 0.15.2779, settings deep review item 19): one organisation currency, new setting org.currency = {code, symbol_position}.
-- Mirror: db/sql/2779_org_currency.sql (kept identical).
--
-- Why: the Finance hub answered currency 'LYD' as a literal in two services and the web app wrote 'LYD' in its money formatter, the dashboard and two panels. The register column type
-- `currency` had no organisation currency behind it. One setting now carries the code (three capitals, ISO 4217) and where the mark sits next to the amount ('locale' = the language
-- decides, as before; 'before' or 'after' forces it). The default is LYD with 'locale', so nothing changes until an admin saves another value. Display only: stored amounts are never
-- converted, a column that names its own currency code (0956) keeps it.
-- No table, no permission key, no role. Two functions, owner pmis_definer, EXECUTE to pmis_app.
--   1. org_currency_json(): any signed-in user. The code and position (the setting, or the default), the defaults, version (seconds of the last change, 0 when never changed), updated_at.
--   2. admin_save_org_currency(code, position, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `org_currency_update`.

-- The setting is guarded like 0294 and 1497: a direct write to org.currency is refused, it changes only through admin_save_org_currency (admin, reason, audited).
DROP TRIGGER IF EXISTS b_settings_org_currency ON settings;
DROP TRIGGER IF EXISTS b_settings_org_currency_update ON settings;
DROP TRIGGER IF EXISTS b_settings_org_currency_delete ON settings;
CREATE TRIGGER b_settings_org_currency BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'org.currency') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_org_currency_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'org.currency' OR NEW.key = 'org.currency') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_org_currency_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'org.currency') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION org_currency_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'org.currency';
  RETURN jsonb_build_object(
    'code', coalesce(s.value ->> 'code', 'LYD'),
    'symbol_position', coalesce(s.value ->> 'symbol_position', 'locale'),
    'default_code', 'LYD',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_org_currency(p_code text, p_position text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; c text := upper(btrim(coalesce(p_code, ''))); pos text := coalesce(p_position, ''); errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF c !~ '^[A-Z]{3}$' THEN errs := errs || public.reg_err_item('/code', 'invalid', 'Three capital letters such as LYD.'); END IF;
  IF pos NOT IN ('locale', 'before', 'after') THEN errs := errs || public.reg_err_item('/symbol_position', 'invalid', 'locale, before or after.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('org.currency', '{"code": "LYD", "symbol_position": "locale"}'::jsonb, 'Settings deep review item 19: the organisation currency (code and where the mark sits). Display only.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'org.currency' FOR UPDATE;
  cur := public.org_currency_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('code', c, 'symbol_position', pos), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'org.currency';
  PERFORM public.log_audit_write('org_currency_update', 'setting', 'org.currency',
    jsonb_build_object('code', cur ->> 'code', 'symbol_position', cur ->> 'symbol_position'), jsonb_build_object('code', c, 'symbol_position', pos), btrim(p_reason));
  RETURN public.org_currency_json();
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['org_currency_json()', 'admin_save_org_currency(text,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
