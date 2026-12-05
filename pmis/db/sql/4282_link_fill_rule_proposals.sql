-- 4282_link_fill_rule_proposals (automation review item 1): the first proposed link-fill rule, seeded INACTIVE.
-- Additive; no table, no grant, no permission change; nothing is deleted. The rule writes nothing until it is switched on in Settings.
-- Mirror: db/sql/4282_link_fill_rule_proposals.sql (kept identical to prisma/migrations/4282_link_fill_rule_proposals/migration.sql).
--
-- The link-fill engine (0772) ships seeded empty: nothing fires until a rule exists and is active. The review asks for a proposed rule set as inactive rows,
-- each switched on only by the owner in Settings (each rule writes data, so each needs his yes). The first proposal: when an invoice is approved, the order
-- it links to learns the invoice number (approved invoice -> order invoice number), so the order screen shows what billed it without re-typing.
-- The order had no field for it, so this adds the optional procurement.invoice_no (text, not required, not in the list); the fill writes only into an EMPTY
-- field (0772 semantics) and never overwrites. The rule row is seeded is_active = false. Every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('procurement', 'invoice_no', 'Invoice no. (optional)', 'رقم الفاتورة (اختياري)', 'text', false, false, false, NULL::jsonb, false, 'Assignment', 82)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_link_fills (register_key, link_field, target_field, source_field, sort_order, is_active)
SELECT v.* FROM (VALUES
  ('invoices', 'procurement_record_id', 'invoice_no', 'invoice_no', 10, false)
) v(register_key, link_field, target_field, source_field, sort_order, is_active)
WHERE EXISTS (SELECT 1 FROM register_links l WHERE l.register_key = v.register_key AND l.field_code = v.link_field)
  AND EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = 'procurement' AND f.code = v.target_field)
ON CONFLICT (register_key, link_field, target_field) DO NOTHING;

SELECT tpl_sync_all();
