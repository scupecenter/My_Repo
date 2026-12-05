-- 8022_autofill_rule_seeds (FINAL-S2, contract 0.15.8022): the rest of the default auto-fill rule set.
-- Mirror: db/sql/8022_autofill_rule_seeds.sql (kept byte-identical).
--
-- The auto-fill engine (8020, L1: guarded setting `registers.link_derive`, door admin_save_link_derive, Settings screen) was loaded with the
-- first default set by 8021 (FINAL-R2: PR/PO into invoices and warehouse, team into quality, the RN number into dismantle). This migration
-- loads the remaining default rules of the agreed set, ON (enabled), editable in Settings like the rest:
--   car_dispatcher.parent_booking_id    -> car_dispatcher.engineer_user_id   -> engineer_user_id   (an extension booking starts with the engineer of the booking it continues)
--   car_dispatcher.parent_booking_id    -> car_dispatcher.driver_user_id     -> driver_user_id     (and its driver)
--   car_dispatcher.parent_booking_id    -> car_dispatcher.guard_user_id      -> guard_user_id      (and its guard; the field is added here)
--   financial_advances.parent_advance_id -> financial_advances.custodian_user_id -> custodian_user_id (a top-up starts with the custodian of the advance it continues)
--   financial_advances.parent_advance_id -> financial_advances.engineer_user_id  -> engineer_user_id  (and its engineer; the field is added here)
--   hlc.procurement_record_id           -> procurement.team_id               -> team_id            (the HLC record starts with the team of its order; the field is added here)
-- The person can still change a filled value; only still-empty fields fill (8020).
--
-- The other agreed themes are already ON and are NOT seeded here, on purpose:
--   * contractor and PR/PO into gecol, hlc, car_dispatcher, financial_advances, warehouse, quality and issues: SHOW derive rules of 0363
--     (extended for gecol by 1090), so the value is read from the order and never stored or typed; a copy would be a second entry.
--   * team into quality, PR/PO into invoices and warehouse, the RN number into dismantle: seeded by 8021.
-- The approval-fill engine (0772, register_link_fills, automation 9) stays seeded empty: none of the agreed themes has a target field on
-- the pointed record for it to fill.
--
-- Idempotent: a rule is appended only when the same (register_key, field, to_field) is not present, so rules a site wrote or edited in
-- Settings are kept untouched. Additive: no table, no grant, role or permission change.

SELECT set_config('app.region_ids', '*', true);

-- the three optional target fields (guard on a booking, engineer on an advance, team on an HLC record); templates pick them up
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('car_dispatcher',     'guard_user_id',    'Guard',    'الحارس',   'user',          false, false, false, NULL::jsonb, false, 'Booking',         211),
  ('financial_advances', 'engineer_user_id', 'Engineer', 'المهندس', 'user',          false, false, false, NULL::jsonb, false, 'Advance',         31),
  ('hlc',                'team_id',          'Team',     'الفريق',   'external_team', false, false, false, NULL::jsonb, false, 'Status and team', 51)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.code);
SELECT tpl_sync_all();

DO $$
DECLARE cur jsonb; r jsonb;
BEGIN
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('registers.link_derive', '[]'::jsonb,
          'Auto-fill rules (L1, 8020; defaults loaded by 8021 and 8022, FINAL-R2/S2): when a linked record is picked in a form, these fields of it fill the still-empty fields of the new record.',
          now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO cur FROM public.settings WHERE key = 'registers.link_derive';
  FOR r IN SELECT e FROM jsonb_array_elements('[
      {"register_key":"car_dispatcher","field":"parent_booking_id","from_field":"engineer_user_id","to_field":"engineer_user_id","enabled":true},
      {"register_key":"car_dispatcher","field":"parent_booking_id","from_field":"driver_user_id","to_field":"driver_user_id","enabled":true},
      {"register_key":"car_dispatcher","field":"parent_booking_id","from_field":"guard_user_id","to_field":"guard_user_id","enabled":true},
      {"register_key":"financial_advances","field":"parent_advance_id","from_field":"custodian_user_id","to_field":"custodian_user_id","enabled":true},
      {"register_key":"financial_advances","field":"parent_advance_id","from_field":"engineer_user_id","to_field":"engineer_user_id","enabled":true},
      {"register_key":"hlc","field":"procurement_record_id","from_field":"team_id","to_field":"team_id","enabled":true}
    ]'::jsonb) e
  LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cur) x
                   WHERE x ->> 'register_key' = r ->> 'register_key' AND x ->> 'field' = r ->> 'field' AND x ->> 'to_field' = r ->> 'to_field') THEN
      cur := cur || jsonb_build_array(r);
    END IF;
  END LOOP;
  UPDATE public.settings SET value = cur WHERE key = 'registers.link_derive';
END $$;
