-- 2350_transmittals_register: Document Transmittals. A formal register of documents sent to or received from a party (contractor, operator, consultant): a number, a direction, a status
-- (Sent / Received / Approved / Rejected), a tracked reply (due date, date, reference, summary), and links to the records the documents belong to. Mirror: db/sql/2350_transmittals_register.sql (kept identical).
-- Additive only: no new table, no new function, no grant, no existing object changed. The register framework of 0019 runs the records, the two approval levels, the audit and the views.
-- Rollout (decRC-1): Applies to: a new register (OFF: enabled = false, switched on in Settings > Registers), its template, Settings lists, Matrix row (empty, the admin names the holders),
-- nav entry, data-reset part and declared register links (switched on in Settings > Register links). No expiry-radar entry is seeded (the radar accepts only enabled registers; once an admin enables the register, `reply_due_date` can be added in Settings > Alerts > Expiry radar). Does not apply to: any existing register or record.
-- transmittal_no is an auto-number column (type of 0955, GR-15): TR-<year>-0001, restarting each year, filled by the system and never typed. An admin changes the prefix, padding, yearly restart and start in Settings > Register columns. The register stays off until an admin switches it on.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('TransmittalDirection', 'Transmittal direction', 'اتجاه الإحالة', false, 'pending', false, 'Outgoing (we send) or incoming (we receive) a transmittal.'),
  ('TransmittalParty', 'Transmittal party kind', 'نوع الجهة', false, 'pending', true, 'The kind of party a transmittal goes to or comes from.'),
  ('TransmittalStatus', 'Transmittal status', 'حالة الإحالة', false, 'pending', false, 'Where a transmittal stands: sent, received, approved or rejected.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('TransmittalDirection', 'Outgoing', 'Outgoing', 'صادر', 10),
  ('TransmittalDirection', 'Incoming', 'Incoming', 'وارد', 20),
  ('TransmittalParty', 'Contractor', 'Contractor', 'مقاول', 10),
  ('TransmittalParty', 'Operator', 'Operator', 'مشغّل', 20),
  ('TransmittalParty', 'Consultant', 'Consultant', 'استشاري', 30),
  ('TransmittalParty', 'Supplier', 'Supplier', 'مورّد', 40),
  ('TransmittalParty', 'Authority', 'Authority', 'جهة رسمية', 50),
  ('TransmittalStatus', 'Sent', 'Sent', 'مرسلة', 10),
  ('TransmittalStatus', 'Received', 'Received', 'مستلمة', 20),
  ('TransmittalStatus', 'Approved', 'Approved', 'معتمدة', 30),
  ('TransmittalStatus', 'Rejected', 'Rejected', 'مرفوضة', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('transmittals', 'Document Transmittals', 'خطابات إحالة الوثائق', 'transmittals', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, false, 223)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('transmittals', 'transmittal_no', 'Transmittal No.', 'رقم الإحالة', 'text', false, false, true, '{"format": "auto_number", "prefix": "TR-", "pad": 4, "yearly": true, "start": 1}'::jsonb, true, 'Transmittal', 10, NULL),
  ('transmittals', 'subject', 'Subject', 'الموضوع', 'text', true, false, false, NULL, true, 'Transmittal', 20, NULL),
  ('transmittals', 'direction', 'Direction', 'الاتجاه', 'list_code', true, false, false, NULL, true, 'Transmittal', 30, 'TransmittalDirection'),
  ('transmittals', 'party_kind', 'Party Kind', 'نوع الجهة', 'list_code', false, false, false, NULL, true, 'Party', 40, 'TransmittalParty'),
  ('transmittals', 'contractor_record_id', 'Contractor / Team', 'المقاول / الفريق', 'text', false, false, false, NULL, true, 'Party', 50, NULL),
  ('transmittals', 'party_name', 'Party Name', 'اسم الجهة', 'text', false, false, false, NULL, true, 'Party', 60, NULL),
  ('transmittals', 'sent_date', 'Sent / Received Date', 'تاريخ الإرسال أو الاستلام', 'date', true, false, false, NULL, true, 'Transmittal', 70, NULL),
  ('transmittals', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Transmittal', 80, 'TransmittalStatus'),
  ('transmittals', 'reply_required', 'Reply Required', 'الرد مطلوب', 'yes_no', false, false, false, NULL, true, 'Reply', 90, NULL),
  ('transmittals', 'reply_due_date', 'Reply Due', 'موعد الرد', 'date', false, false, false, NULL, true, 'Reply', 100, NULL),
  ('transmittals', 'reply_date', 'Reply Date', 'تاريخ الرد', 'date', false, false, false, NULL, true, 'Reply', 110, NULL),
  ('transmittals', 'reply_ref', 'Reply Reference', 'مرجع الرد', 'text', false, false, false, NULL, false, 'Reply', 120, NULL),
  ('transmittals', 'reply_summary', 'Reply Summary', 'ملخص الرد', 'text', false, false, false, NULL, false, 'Reply', 130, NULL),
  ('transmittals', 'issue_record_id', 'Related Issue', 'البلاغ المرتبط', 'text', false, false, false, NULL, false, 'Links', 140, NULL),
  ('transmittals', 'deliverable_record_id', 'Related Deliverable', 'المخرج المرتبط', 'text', false, false, false, NULL, false, 'Links', 150, NULL),
  ('transmittals', 'as_built_record_id', 'Related As-Built', 'سجل كما نُفّذ المرتبط', 'text', false, false, false, NULL, false, 'Links', 160, NULL),
  ('transmittals', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 170, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('transmittals', 'Transmittal', 'الإحالة', 10),
    ('transmittals', 'Party', 'الجهة', 20),
    ('transmittals', 'Reply', 'الرد', 30),
    ('transmittals', 'Links', 'الروابط', 40),
    ('transmittals', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-TRANSMITTALS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "subject", "sent_date"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'transmittals'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('transmittals', 'registers', 45, '2350')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false). A link whose target register is not installed is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('transmittals', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 600),
  ('transmittals', 'issue_record_id', 'issues', NULL, true, ARRAY['code', 'name'], false, 601),
  ('transmittals', 'deliverable_record_id', 'deliverables', NULL, true, ARRAY['code', 'name'], false, 602),
  ('transmittals', 'as_built_record_id', 'as_built', NULL, true, ARRAY['code', 'name'], false, 603)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''transmittals'', ''registers'', ''project'', 304, ''Document Transmittals'', ''خطابات إحالة الوثائق'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''transmittals''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''transmittals''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''transmittals''');
  END IF;
END $$;


-- No expiry-radar entry is seeded: admin_set_expiry_radar accepts only enabled registers, so an entry for a register that starts OFF would make every save of the radar list fail (422). The date field reply_due_date is a candidate once the register is enabled.
