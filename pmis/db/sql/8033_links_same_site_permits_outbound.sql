-- 8033_links_same_site_permits_outbound: AH-71 G-B08 and G-B22 (registers review 2026-12-05). Mirror: apps/api/prisma/migrations/8033_links_same_site_permits_outbound/migration.sql
-- (byte-identical). SAFE TO REPEAT. Additive: five link flags, two register fields, two register links. No table, no grant, no permission change, nothing deleted.
--
-- G-B08: dismantle.procurement_order_id, car_dispatcher/gecol/contract_boq/meetings.procurement_record_id accepted a procurement record of another site: the 0410 update set
--   same_site only for warehouse, issues, quality, change_control, financial_advances and invoices. Those five rows get same_site = true (only where it is still false).
--   A link already saved across sites is not touched; it is flagged by the orphan report when the check is switched on (Settings, Register links). enforce stays as it is.
-- G-B22: permits_hse (Site Requests and Permits) pointed nowhere. It gets two optional declared links: procurement_record_id (the order the work or permit belongs to) and
--   acquisition_record_id (the acquisition behind a site request), both same_site, enforce off like the older links. The reverse links (acquisition, incidents) already exist.
SELECT set_config('app.region_ids', '*', true);

UPDATE public.register_links SET same_site = true
 WHERE same_site = false AND target_register = 'procurement'
   AND (register_key, field_code) IN (('dismantle', 'procurement_order_id'), ('car_dispatcher', 'procurement_record_id'), ('gecol', 'procurement_record_id'),
                                      ('contract_boq', 'procurement_record_id'), ('meetings', 'procurement_record_id'));

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT 'permits_hse', v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL, false, 'Links', v.sort_order, NULL
FROM (VALUES
  ('procurement_record_id', 'Procurement order (optional)', 'أمر الشراء (اختياري)', 180),
  ('acquisition_record_id', 'Acquisition (optional)', 'الاستحواذ (اختياري)', 190)
) v(code, label_en, label_ar, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'permits_hse')
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'permits_hse', v.field_code, v.target, NULL::text, true, v.lf, false, v.sort_order
FROM (VALUES
  ('procurement_record_id', 'procurement', ARRAY['po_wo_no', 'pr_no']::text[], 1330),
  ('acquisition_record_id', 'acquisition', ARRAY['candidate', 'address']::text[], 1340)
) v(field_code, target, lf, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'permits_hse') AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target)
ON CONFLICT DO NOTHING;

SELECT tpl_sync_all();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('links_same_site_permits_outbound_applied', 'workflow', NULL, jsonb_build_object('same_site', 5, 'fields', ARRAY['procurement_record_id', 'acquisition_record_id']),
        'AH-71 G-B08 and G-B22 (migration 8033): same-site on five procurement links; two outbound links on permits_hse.');
