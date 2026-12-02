-- 1139_site_leases_register: the Site Lease and Landlord Relations register: lease terms, rent schedule dates and renewal dates and status (dates and status only, no payments), and landlord complaints, community objections and access disputes with escalation to the Issue Log. Used after on-air.
-- Mirror: db/sql/1138_site_leases_register.sql (kept identical).
-- Row GR-8 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Acquisition and Permits by link (standing rule decGRR), Stakeholder Directory (G-9) is linked. Renewal date feeds the expiry radar (90, 30, 7 days). Not included by decision: rent payments. Follow-up named on this row: auto-escalate a dispute to the Issue Log. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('LeaseRowKind', 'Lease row kind', 'نوع سجل الإيجار', false, 'pending', false, 'Lease or relationship row (GR-8).'),
  ('LeaseStatus', 'Lease / case status', 'حالة العقد أو الحالة', false, 'pending', false, 'Status of a lease or case (GR-8).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('LeaseRowKind', 'Lease', 'Lease', 'عقد إيجار', 10),
  ('LeaseRowKind', 'Complaint', 'Landlord complaint', 'شكوى المالك', 20),
  ('LeaseRowKind', 'Objection', 'Community objection', 'اعتراض المجتمع', 30),
  ('LeaseRowKind', 'AccessDispute', 'Access dispute', 'نزاع وصول', 40),
  ('LeaseStatus', 'Active', 'Active', 'ساري', 10),
  ('LeaseStatus', 'Renewal', 'In renewal', 'قيد التجديد', 20),
  ('LeaseStatus', 'Expired', 'Expired', 'منتهي', 30),
  ('LeaseStatus', 'Open', 'Open', 'مفتوح', 40),
  ('LeaseStatus', 'Escalated', 'Escalated', 'مصعّد', 50),
  ('LeaseStatus', 'Closed', 'Closed', 'مغلق', 60)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('site_leases', 'Site Leases & Landlord Relations', 'عقود إيجار المواقع وعلاقة الملاك', 'site_leases', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 224)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('site_leases', 'row_kind', 'Kind', 'النوع', 'list_code', true, false, false, NULL, true, 'Row', 10, 'LeaseRowKind'),
  ('site_leases', 'landlord_name', 'Landlord / Party', 'المالك / الجهة', 'text', false, false, false, NULL, true, 'Row', 20, NULL),
  ('site_leases', 'lease_status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Row', 30, 'LeaseStatus'),
  ('site_leases', 'lease_start', 'Lease Start', 'بداية العقد', 'date', false, false, false, NULL, false, 'Lease', 40, NULL),
  ('site_leases', 'lease_end', 'Lease End', 'نهاية العقد', 'date', false, false, false, NULL, true, 'Lease', 50, NULL),
  ('site_leases', 'renewal_date', 'Renewal Date', 'تاريخ التجديد', 'date', false, false, false, NULL, true, 'Lease', 60, NULL),
  ('site_leases', 'lease_terms', 'Terms', 'الشروط', 'text', false, false, false, NULL, false, 'Lease', 70, NULL),
  ('site_leases', 'case_date', 'Case Date', 'تاريخ الحالة', 'date', false, false, false, NULL, false, 'Case', 80, NULL),
  ('site_leases', 'case_summary', 'Summary', 'الملخص', 'text', false, false, false, NULL, false, 'Case', 90, NULL),
  ('site_leases', 'issue_record_id', 'Escalated Issue', 'المشكلة المصعّدة', 'text', false, false, false, NULL, false, 'Links', 100, NULL),
  ('site_leases', 'stakeholder_id', 'Stakeholder', 'الجهة', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('site_leases', 'permit_record_id', 'Permit', 'التصريح', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('site_leases', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('site_leases', 'Row', 'السجل', 10),
    ('site_leases', 'Lease', 'العقد', 20),
    ('site_leases', 'Case', 'الحالة', 30),
    ('site_leases', 'Links', 'الروابط', 40),
    ('site_leases', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-SITE-LEASES', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "row_kind", "landlord_name"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'site_leases'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('site_leases', 'registers', 46, '1139')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('site_leases', 'issue_record_id', 'issues', NULL, true, ARRAY['code', 'title'], false, 500),
  ('site_leases', 'stakeholder_id', 'stakeholder_directory', NULL, false, ARRAY['org_name', 'contact_name'], false, 501),
  ('site_leases', 'permit_record_id', 'permits_hse', NULL, true, ARRAY['permit_type', 'status'], false, 502)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''site_leases'', ''registers'', ''project'', 305, ''Site Leases & Landlord Relations'', ''عقود إيجار المواقع وعلاقة الملاك'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''site_leases''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''site_leases''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''site_leases''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,site_leases}', '{"field": "renewal_date", "lead_days": [90, 30, 7]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'site_leases');
