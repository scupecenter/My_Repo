-- 9488_warehouse_valuation: optional unit cost on warehouse receipt lines and a stock value (Warehouse > Stock, dashboard stock card). Off by default.
-- Mirror: db/sql/9488_warehouse_valuation.sql (same number and name, byte-identical).
--
--   * wh_movement_lines.unit_cost (numeric, optional, never negative): the price of one unit on a receipt line (PL / OPEN). Issues, returns and adjustments carry none.
--   * Setting warehouse.valuation = {"enabled": false}: off by default, guarded like 0294, changed only through admin_set_wh_valuation (System Admin, reason, audited).
--     Read through wh_valuation_state(). While it is off a line with a unit cost is refused, and no value is shown anywhere.
--   * wh_create_movement stores the cost: its stored text is patched in place (marker wh_line_cost, idempotent), never rebuilt from an old body, so every later patch stays.
--     The check lives in the internal helper wh_line_cost (no right for pmis_app).
--   * The value is read, not stored: the weighted average unit cost of the posted costed receipt lines of an item times the item's stock on hand.
--   Additive: one nullable column, one setting, four functions. No table, no permission, no role and no other default changes. No new table: no data-reset step.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

ALTER TABLE wh_movement_lines ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14,4) CHECK (unit_cost IS NULL OR unit_cost >= 0);
COMMENT ON COLUMN wh_movement_lines.unit_cost IS '9488: optional price of one unit on a receipt line (PL / OPEN). Written only by wh_create_movement while the setting warehouse.valuation is on.';

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.valuation', '{"enabled": false}'::jsonb, 'Warehouse valuation (9488): unit cost on receipt lines and the stock value. Off by default. Changed only through admin_set_wh_valuation.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_wh_valuation ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_valuation_update ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_valuation_delete ON settings;
CREATE TRIGGER b_settings_wh_valuation BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.valuation') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_valuation_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.valuation' OR NEW.key = 'warehouse.valuation') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_valuation_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.valuation') EXECUTE FUNCTION settings_guarded_keys();

-- Internal: is the valuation on.
CREATE OR REPLACE FUNCTION wh_valuation_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'warehouse.valuation'), false)
$$;

-- Door (read): the setting for any signed-in actor, with its version and whether the caller may change it.
CREATE OR REPLACE FUNCTION wh_valuation_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.valuation';
  RETURN jsonb_build_object('enabled', public.wh_valuation_on(),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', CASE WHEN coalesce(public.app_actor_is_system_admin(), false) THEN coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb) ELSE 'null'::jsonb END,
    'version', public.settings_etag('warehouse.valuation'), 'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

-- Door (write): System Admin, reason, If-Match, audited.
CREATE OR REPLACE FUNCTION admin_set_wh_valuation(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the warehouse valuation.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the valuation is on.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.valuation', '{"enabled": false}'::jsonb, 'Warehouse valuation (9488): unit cost on receipt lines and the stock value. Off by default. Changed only through admin_set_wh_valuation.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.valuation' FOR UPDATE;
  cur := public.wh_valuation_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the valuation setting in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.valuation';
  res := public.wh_valuation_state();
  PERFORM public.log_audit_write('wh_valuation_update', 'setting', 'warehouse.valuation', jsonb_build_object('enabled', cur -> 'enabled'), jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

-- Internal: the unit cost of one line of wh_create_movement. NULL when the line names none. Refused on a document that is not a receipt, while the setting is off,
-- or when the value is not a number from 0 up.
CREATE OR REPLACE FUNCTION wh_line_cost(p_kind text, p_line jsonb) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := p_line -> 'unit_cost'; c numeric;
BEGIN
  IF v IS NULL OR jsonb_typeof(v) = 'null' THEN RETURN NULL; END IF;
  IF p_kind IS DISTINCT FROM 'receipt' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines/unit_cost', 'not_a_receipt', 'Only a receipt line (PL or OPEN) takes a unit cost.')));
  END IF;
  IF NOT public.wh_valuation_on() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines/unit_cost', 'valuation_off', 'The warehouse valuation is off: a System Admin turns it on in Warehouse > Stock.')));
  END IF;
  IF jsonb_typeof(v) <> 'number' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines/unit_cost', 'invalid', 'The unit cost is a number.')));
  END IF;
  c := (v #>> '{}')::numeric;
  IF c < 0 OR c >= 1000000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines/unit_cost', 'out_of_range', 'The unit cost is from 0 up to 999999999.')));
  END IF;
  RETURN round(c, 4);
END $$;

-- wh_create_movement: the line insert also stores the cost. Patched in place (idempotent), never rebuilt. The anchor is the insert as 3822 (warehouse lots) leaves it, with its RETURNING clause.
DO $$
DECLARE
  def text := pg_get_functiondef('public.wh_create_movement(text,uuid,jsonb,jsonb)'::regprocedure);
  old_ text := E'INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order)\n    VALUES (mid, iid, q, qa, ln ->> ''condition'', sers, i) RETURNING id INTO lid;';
  new_ text := E'INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order, unit_cost)\n    VALUES (mid, iid, q, qa, ln ->> ''condition'', sers, i, public.wh_line_cost(kind_, ln)) RETURNING id INTO lid;';
BEGIN
  IF position('wh_line_cost' IN def) = 0 THEN
    IF position(old_ IN def) = 0 THEN RAISE EXCEPTION 'wh_create_movement() has no line insert to patch'; END IF;
    EXECUTE replace(def, old_, new_);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_valuation_on()', 'wh_valuation_state()', 'admin_set_wh_valuation(boolean,text,integer)', 'wh_line_cost(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- the two settings doors only; wh_valuation_on and wh_line_cost are internal
    GRANT EXECUTE ON FUNCTION wh_valuation_state(), admin_set_wh_valuation(boolean, text, integer) TO pmis_app;
  END IF;
END $$;
