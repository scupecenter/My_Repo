-- 3823_warehouse_currency: the warehouse currency (setting warehouse.currency, default LYD). It labels the unit cost and the stock value of the valuation
-- (1497) everywhere they show; it converts nothing. Changed only through admin_set_wh_currency (System Admin, reason, If-Match, audited).
-- Mirror: db/sql/3823_warehouse_currency.sql (same number and name, byte-identical).
--
--   * Setting warehouse.currency = {"code": "LYD"}: guarded like 1497, changed only through admin_set_wh_currency.
--   * wh_currency() reads the code (LYD when the setting is missing or malformed); wh_currency_state() is the read door with version and can_edit.
--   Additive: one setting, three functions. No table, no permission, no role and no other default changes. No new table: no data-reset step.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.currency', '{"code": "LYD"}'::jsonb, 'Warehouse currency (3823): the currency code labelling the unit cost and the stock value. Default LYD. Changed only through admin_set_wh_currency.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_wh_currency ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_currency_update ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_currency_delete ON settings;
CREATE TRIGGER b_settings_wh_currency BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.currency') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_currency_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.currency' OR NEW.key = 'warehouse.currency') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_currency_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.currency') EXECUTE FUNCTION settings_guarded_keys();

-- Internal: the currency code in force (LYD when the setting is missing or holds no well-formed code).
CREATE OR REPLACE FUNCTION wh_currency() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT s.value ->> 'code' FROM public.settings s WHERE s.key = 'warehouse.currency' AND s.value ->> 'code' ~ '^[A-Z]{3}$'), 'LYD')
$$;

-- Door (read): the setting for any signed-in actor, with its version and whether the caller may change it.
CREATE OR REPLACE FUNCTION wh_currency_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.currency';
  RETURN jsonb_build_object('code', public.wh_currency(),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', CASE WHEN coalesce(public.app_actor_is_system_admin(), false) THEN coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb) ELSE 'null'::jsonb END,
    'version', public.settings_etag('warehouse.currency'), 'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

-- Door (write): System Admin, reason, If-Match, audited.
CREATE OR REPLACE FUNCTION admin_set_wh_currency(p_code text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the warehouse currency.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR btrim(p_code) !~ '^[A-Z]{3}$' THEN PERFORM public.wfe_err1('/code', 'invalid', 'The currency is a three-letter code (ISO 4217), such as LYD or USD.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.currency', '{"code": "LYD"}'::jsonb, 'Warehouse currency (3823): the currency code labelling the unit cost and the stock value. Default LYD. Changed only through admin_set_wh_currency.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.currency' FOR UPDATE;
  cur := public.wh_currency_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur ->> 'code' = btrim(p_code) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the warehouse currency in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('code', btrim(p_code)), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.currency';
  res := public.wh_currency_state();
  PERFORM public.log_audit_write('wh_currency_update', 'setting', 'warehouse.currency', jsonb_build_object('code', cur -> 'code'), jsonb_build_object('code', res -> 'code'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_currency()', 'wh_currency_state()', 'admin_set_wh_currency(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- the two settings doors only; wh_currency is internal
    GRANT EXECUTE ON FUNCTION wh_currency_state(), admin_set_wh_currency(text, text, integer) TO pmis_app;
  END IF;
END $$;
