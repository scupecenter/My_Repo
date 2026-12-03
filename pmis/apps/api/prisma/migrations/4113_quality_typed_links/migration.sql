-- 4113_quality_typed_links (R-3 13a): the generic quality.linked_record text slot becomes typed links per source register.
-- Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/4113_quality_typed_links.sql (kept identical to prisma/migrations/4113_quality_typed_links/migration.sql).
--
-- Same mechanism as 0596/0888: each link is an optional text field that holds the id of a record of another register,
-- declared once in `register_links` (0409), so it gets the generic picker, the Related records panel (both sides), the
-- orphan report and the filters without new code. All declared with enforce = false: switch the check on in Settings
-- after the orphan check (register_link_orphans()).
--   quality.warehouse_record_id  -> warehouse   the receipt or movement the point was found on (same site)
--   quality.as_built_record_id   -> as_built    the as-built row the point concerns (same site)
--   quality.incident_record_id   -> incidents   the incident the point follows (same site)
--   quality.issue_record_id      -> issues      the issue the point follows (same site)
-- The old generic `linked_record` slot is hidden, not deleted: recorded ids stay in the records and the field can be
-- brought back from Settings (the house hide-don't-delete pattern). A row is written only when both registers exist,
-- and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('quality', 'warehouse_record_id', 'Warehouse record (optional)',  'سجل المخزن (اختياري)',   'text', false, false, false, NULL::jsonb, false, 'Root cause', 141),
  ('quality', 'as_built_record_id',  'As-built record (optional)',   'سجل التنفيذ (اختياري)',  'text', false, false, false, NULL::jsonb, false, 'Root cause', 142),
  ('quality', 'incident_record_id',  'Incident (optional)',          'الحادثة (اختياري)',      'text', false, false, false, NULL::jsonb, false, 'Root cause', 143),
  ('quality', 'issue_record_id',     'Issue (optional)',             'المشكلة (اختياري)',      'text', false, false, false, NULL::jsonb, false, 'Root cause', 144)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('quality', 'warehouse_record_id', 'warehouse', NULL::text, true, ARRAY['doc_no', 'doc_date']::text[],           false, 1290),
  ('quality', 'as_built_record_id',  'as_built',  NULL::text, true, ARRAY['configuration']::text[],                false, 1291),
  ('quality', 'incident_record_id',  'incidents', NULL::text, true, ARRAY['incident_date', 'incident_type']::text[], false, 1292),
  ('quality', 'issue_record_id',     'issues',    NULL::text, true, ARRAY['issue_no', 'issue_category']::text[],   false, 1293)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

UPDATE register_fields SET is_active = false, required = false, in_list = false
 WHERE register_key = 'quality' AND code = 'linked_record';

SELECT tpl_sync_all();
