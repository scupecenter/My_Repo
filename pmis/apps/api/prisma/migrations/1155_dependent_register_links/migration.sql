-- 1155_dependent_register_links: declares the register links whose target register was not installed yet when the source register's migration ran.
-- Mirror: db/sql/1155_dependent_register_links.sql (kept identical).
-- Additive and safe to repeat. Each link is declared only when its source field and its target register both exist and the link is not declared yet;
-- enforce = false, like the other new links (switch on in Settings > Register links after the orphan check). No permission or security logic.
-- Rollout (decRC-1): applies to the five links of the build list that depend on a register built in the same batch:
--   hse_indicators.ncr_record_id -> ncr_capa (GR-3), site_leases.stakeholder_id -> stakeholder_directory (GR-8), om_tickets.warranty_record_id -> warranty_dlp (G-6),
--   material_reconciliation.boq_record_id -> contract_boq (GR-5), lessons_learned.ncr_record_id -> ncr_capa (GR-10).
-- On a database where the migrations ran in number order these links already exist and this does nothing.

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.register_key, v.field_code, v.target_register, NULL, v.same_site, v.label_fields, false, v.sort_order
  FROM (VALUES
    ('hse_indicators', 'ncr_record_id', 'ncr_capa', true, ARRAY['ncr_no', 'source'], 503),
    ('site_leases', 'stakeholder_id', 'stakeholder_directory', false, ARRAY['org_name', 'contact_name'], 501),
    ('om_tickets', 'warranty_record_id', 'warranty_dlp', true, ARRAY['warranty_kind', 'serial_no'], 501),
    ('material_reconciliation', 'boq_record_id', 'contract_boq', false, ARRAY['boq_no', 'item_desc'], 505),
    ('lessons_learned', 'ncr_record_id', 'ncr_capa', false, ARRAY['ncr_no', 'source'], 541)
  ) AS v(register_key, field_code, target_register, same_site, label_fields, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;
