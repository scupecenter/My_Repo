-- 8021_auto_read_rule_seeds (FINAL-R2, contract 0.15.8021): the default auto-read rules.
-- Mirror: db/sql/8021_auto_read_rule_seeds.sql (kept byte-identical).
--
-- The auto-read engine (8020, L1: setting `registers.link_derive`, door register_link_derive, Settings screen) ships EMPTY (#654/#778,
-- #983/#985 seed no rules). This migration loads the default set: when a person picks the linked record in a record form, the still-empty
-- fields below fill in from that record; the person can still change them (a copy, not a read-only derive). Rules, register / link field ->
-- field of the linked register -> field of this register:
--   invoices.procurement_record_id   -> procurement.po_wo_no -> order_po_wo_no,  procurement.pr_no -> order_pr_no
--   warehouse.procurement_order_id   -> procurement.po_wo_no -> po_wo_no,        procurement.pr_no -> pr_no
--   quality.procurement_order_id     -> procurement.team_id  -> team_id
--   dismantle.closing_rn_id          -> warehouse.doc_no     -> closing_rn_ref   (the RN number of the closing return note)
-- gecol, hlc, car_dispatcher and financial_advances are NOT here on purpose: they read the contractor and the PR/PO of the order through
-- the SHOW derive rules (0363, extended by 1090 for gecol), so the value is never stored and never typed; a copy would be a second entry.
-- Additive and idempotent: ON CONFLICT DO NOTHING, so a site that already wrote its own rules keeps them untouched.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('registers.link_derive',
        '[{"register_key":"invoices","field":"procurement_record_id","from_field":"po_wo_no","to_field":"order_po_wo_no","enabled":true},
          {"register_key":"invoices","field":"procurement_record_id","from_field":"pr_no","to_field":"order_pr_no","enabled":true},
          {"register_key":"warehouse","field":"procurement_order_id","from_field":"po_wo_no","to_field":"po_wo_no","enabled":true},
          {"register_key":"warehouse","field":"procurement_order_id","from_field":"pr_no","to_field":"pr_no","enabled":true},
          {"register_key":"quality","field":"procurement_order_id","from_field":"team_id","to_field":"team_id","enabled":true},
          {"register_key":"dismantle","field":"closing_rn_id","from_field":"doc_no","to_field":"closing_rn_ref","enabled":true}]'::jsonb,
        'Auto-read rules (L1, 8020; defaults loaded by 8021, FINAL-R2): when a linked record is picked in a form, these fields of it fill the still-empty fields of the new record.',
        now())
ON CONFLICT (key) DO NOTHING;
