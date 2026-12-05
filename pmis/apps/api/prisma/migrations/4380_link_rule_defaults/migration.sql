-- 4380_link_rule_defaults: the rule engines of the register links no longer ship empty (gap 10 of the links review). Additive, data only.
-- Mirror: db/sql/4380_link_rule_defaults.sql (kept byte-identical to prisma/migrations/4380_link_rule_defaults/migration.sql).
--
-- Two engines exist and both were seeded empty: register_link_fills (0772: an approved record copies a field into the EMPTY field of the record it links to,
-- when that record is still in entry) and link_triggers (0629: an approved record PROPOSES the same copy into an approved target, opt-in per row).
-- This migration adds a small proposed set to each, all ON (register_link_fills.is_active = true, link_triggers.enabled = true; owner decision 2026-12-05: switch on, configurable). A fill copies only into an EMPTY field of a record still in entry and a trigger only PROPOSES, so on is safe. A
-- System Admin can switch any row off or edit it in Settings, with a reason and the existing audit. No new table, grant, key or function: only rows in the two tables.
-- Each candidate is inserted only if the link is declared and active, both fields exist, are not derived and have the same type, so a missing field skips the row.
--   hlc.procurement_record_id:   hlc_approval_date -> procurement.hlc_approval_date
--   gecol.procurement_record_id: installation_finish -> procurement.actual_end
-- Re-running adds nothing (ON CONFLICT DO NOTHING); a row an admin already changed is never touched.
WITH cand(register_key, link_field, source_field, target_field, ord) AS (VALUES
  ('hlc', 'procurement_record_id', 'hlc_approval_date', 'hlc_approval_date', 9010),
  ('gecol', 'procurement_record_id', 'installation_finish', 'actual_end', 9020)
), ok AS (
  SELECT c.*, l.target_register FROM cand c
    JOIN register_links l ON l.register_key = c.register_key AND l.field_code = c.link_field AND l.is_active
    JOIN register_fields s ON s.register_key = c.register_key AND s.code = c.source_field AND s.is_active AND NOT s.derived AND s.field_type IN ('date', 'list', 'list_code')
    JOIN register_fields t ON t.register_key = l.target_register AND t.code = c.target_field AND t.is_active AND NOT t.derived AND t.field_type = s.field_type
)
INSERT INTO register_link_fills (register_key, link_field, target_field, source_field, sort_order, is_active)
SELECT register_key, link_field, target_field, source_field, ord, true FROM ok
ON CONFLICT (register_key, link_field, target_field) DO NOTHING;

WITH cand(register_key, link_field, source_field, target_field) AS (VALUES
  ('hlc', 'procurement_record_id', 'hlc_approval_date', 'hlc_approval_date'),
  ('gecol', 'procurement_record_id', 'installation_finish', 'actual_end')
), ok AS (
  SELECT c.*, l.target_register FROM cand c
    JOIN register_links l ON l.register_key = c.register_key AND l.field_code = c.link_field AND l.is_active
    JOIN register_fields s ON s.register_key = c.register_key AND s.code = c.source_field AND s.is_active AND NOT s.derived AND s.field_type IN ('date', 'list', 'list_code')
    JOIN register_fields t ON t.register_key = l.target_register AND t.code = c.target_field AND t.is_active AND NOT t.derived AND t.field_type = s.field_type
)
INSERT INTO link_triggers (register_key, field_code, source_field, target_field, enabled)
SELECT register_key, link_field, source_field, target_field, true FROM ok
ON CONFLICT (register_key, field_code, target_field) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('link_rule_defaults_applied', 'workflow', NULL,
        jsonb_build_object('fills', 'register_link_fills', 'triggers', 'link_triggers', 'state', 'on'),
        'Link fills and link triggers: a proposed set shipped switched on, editable in Settings (migration 4380).');
