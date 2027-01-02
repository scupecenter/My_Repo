-- 202701021613_site_chain_links: links for acquisition, rf_design and readiness_handover (LS-1 item 1, contract 0.15.1081). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/202701021613_site_chain_links.sql (kept identical to prisma/migrations/202701021613_site_chain_links/migration.sql).
--
-- Registers that had only a site link now point to the records they depend on: acquisition to the permit and the RF design, RF design back to the acquisition candidate, readiness to the as-built and the quality record.
-- Each link is an optional field that holds the id of a record of another register, declared once in `register_links` (0409), same site, enforce = false:
-- the generic picker, the Related records panel (both sides), the orphan report and the filters come with it. Switch the check on in Settings after the orphan check.
-- The field goes into the last section of its register, after the last field.
--   acquisition.permit_id -> permits_hse
--   acquisition.rf_design_id -> rf_design
--   rf_design.acquisition_id -> acquisition
--   readiness_handover.as_built_id -> as_built
--   readiness_handover.snag_record_id -> quality
-- A row is written only when both registers exist, and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('acquisition', 'permit_id', 'Permit to work (optional)', 'تصريح العمل (اختياري)'),
  ('acquisition', 'rf_design_id', 'RF design (optional)', 'تصميم الراديو (اختياري)'),
  ('rf_design', 'acquisition_id', 'Acquisition candidate (optional)', 'مرشح الاستحواذ (اختياري)'),
  ('readiness_handover', 'as_built_id', 'As-built (optional)', 'المنفّذ كما بُني (اختياري)'),
  ('readiness_handover', 'snag_record_id', 'Quality record or snag (optional)', 'سجل الجودة أو الملاحظة (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('acquisition', 'permit_id', 'permits_hse', NULL::text, true, ARRAY['permit_type', 'status']::text[], false, 1210),
  ('acquisition', 'rf_design_id', 'rf_design', NULL::text, true, ARRAY['site_type', 'cluster_id']::text[], false, 1220),
  ('rf_design', 'acquisition_id', 'acquisition', NULL::text, true, ARRAY['candidate', 'address']::text[], false, 1230),
  ('readiness_handover', 'as_built_id', 'as_built', NULL::text, true, ARRAY['configuration']::text[], false, 1240),
  ('readiness_handover', 'snag_record_id', 'quality', NULL::text, true, ARRAY['record_code', 'stage']::text[], false, 1250)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
