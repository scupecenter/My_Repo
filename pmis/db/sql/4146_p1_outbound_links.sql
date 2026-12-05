-- Outbound link fields and same_site fix (records review 2026-12-05, gaps G-B08, G-B22, G-B23, G-B24; docs/plans/2026-12-05-p1-outbound-links.md).
-- Additive: new fields + register_links rows with enforce=false; same_site UPDATE mirrors 0409. Mirror: apps/api/prisma/migrations/4146_p1_outbound_links/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('permits_hse', 'procurement_record_id', 'Procurement Order',  'أمر الشراء',      'text', false, false, false, NULL, false, 'Request',    96, NULL),
  ('permits_hse', 'acquisition_record_id', 'Acquisition Record', 'سجل الاستحواذ',  'text', false, false, false, NULL, false, 'Request',    97, NULL),
  ('procurement', 'contractor_record_id',  'Contractor Record',  'سجل المقاول',    'text', false, false, false, NULL, false, 'Assignment', 83, NULL),
  ('contractors', 'procurement_record_id', 'Procurement Order',  'أمر الشراء',     'text', false, false, false, NULL, false, 'Contract',   52, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('permits_hse', 'procurement_record_id', 'procurement', NULL::text,   true,  ARRAY['po_wo_no|pr_no', '@party']::text[],        false, 1400),
  ('permits_hse', 'acquisition_record_id', 'acquisition', NULL::text,   true,  ARRAY['candidate', 'owner_landlord']::text[],      false, 1410),
  ('procurement', 'contractor_record_id',  'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1420),
  ('contractors', 'procurement_record_id', 'procurement', NULL::text,   false, ARRAY['po_wo_no|pr_no', '@party']::text[],         false, 1430)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- G-B08: site-scoped registers accept a procurement record of another site; mirror the 0409 update for these five.
UPDATE public.register_links SET same_site = true
 WHERE target_register = 'procurement' AND register_key IN ('dismantle', 'car_dispatcher', 'gecol', 'contract_boq', 'meetings')
   AND same_site IS DISTINCT FROM true;

SELECT tpl_sync_all();
