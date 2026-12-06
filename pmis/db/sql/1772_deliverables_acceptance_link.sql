-- 1772_deliverables_acceptance_link: LS-1 item 8: a deliverable points to its acceptance test (deliverables.acceptance_record_id -> acceptance_tests).
-- Mirror: db/sql/1772_deliverables_acceptance_link.sql (kept identical to prisma/migrations/1772_deliverables_acceptance_link/migration.sql).
-- Stacked on the Acceptance Tests register (G-2, migration 1131): 1087 declared this link only when the target register existed, so main skipped the row; this adds it now that acceptance_tests exists.
-- Additive and idempotent; data-only INSERT. No table, no grant, no permission change. payment_ref and change_ticket_id stay plain text by decision.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('deliverables', 'acceptance_record_id', 'acceptance_tests', NULL::text, false, ARRAY['result']::text[], false, 1340)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;
