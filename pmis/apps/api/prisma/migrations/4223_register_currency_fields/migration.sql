-- 4223_register_currency_fields
-- A-all-1(4): every amount is a bare number with no currency field. Add a
-- currency field alongside the money fields that do not have one yet, following
-- the pattern the per-register PRs use: a 'list' field with options
-- ["LYD", "USD", "EUR"], placed in the same section right after its amount,
-- defaulting to 'LYD' per the financial_advances register rule (0076:71).
-- Currency fields already added by the per-register PRs are NOT duplicated
-- here: procurement (#3028), invoices and contract_boq (#3038), contractors
-- (#3029), warehouse (#3033), acquisition (#3036), warranty (#3038).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields
  (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue, default_value)
VALUES
  -- Financial advances: the five amounts (requested / approved / disbursed /
  -- expense / returned) are all LYD by the register rule; one currency field
  -- in the Advance section governs them.
  ('financial_advances', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Advance', 85, NULL, '"LYD"'::jsonb),
  -- Grid power: connection_fee / deposit (#3026).
  ('gecol', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Notice and works', 88, NULL, '"LYD"'::jsonb),
  -- Optical fiber: service_cost (#3027).
  ('hlc', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Installation and test', 78, NULL, '"LYD"'::jsonb),
  -- Quality: rework_cost (#3031).
  ('quality', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Result and closure', 116, NULL, '"LYD"'::jsonb),
  -- Risks: contingency_cost (#3032).
  ('risks', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Response', 116, NULL, '"LYD"'::jsonb),
  -- Change control: cost_impact (#3032).
  ('change_control', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Values', 63, NULL, '"LYD"'::jsonb),
  -- Dismantle: dismantle_cost (#3037).
  ('dismantle', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Close', 77, NULL, '"LYD"'::jsonb),
  -- Car dispatcher: trip_cost (#3039).
  ('car_dispatcher', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Booking', 289, NULL, '"LYD"'::jsonb),
  -- Tools and equipment: purchase_price (#3038).
  ('tools_equipment', 'currency', 'Currency', 'العملة', 'list', false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Equipment', 37, NULL, '"LYD"'::jsonb)
ON CONFLICT (register_key, code) DO NOTHING;

-- The financial_advances read projection (reg_data_for, 0076) injected a fixed
-- '{"currency": "LYD"}' for every record. Once the field exists that would mask
-- a stored currency, so the injection now keeps a stored value and defaults to
-- LYD when none is stored. Patch in place (same pattern as 0956): fail loudly
-- if the anchor line is gone, so a silent no-op is impossible.
DO $$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('public.reg_data_for(uuid, text, text, uuid, jsonb)'::regprocedure);
  IF src NOT LIKE '%out := out || ''{"currency": "LYD"}''::jsonb;%' THEN
    RAISE EXCEPTION '4223: reg_data_for currency anchor not found';
  END IF;
  src := replace(src,
    '    out := out || ''{"currency": "LYD"}''::jsonb;',
    '    out := out || jsonb_build_object(''currency'', coalesce(p_data ->> ''currency'', ''LYD''));');
  EXECUTE src;
END $$;

SELECT tpl_sync_all();
