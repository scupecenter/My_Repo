-- 1141_om_tickets_register: the post-handover O&M register: preventive-maintenance plan rows and fault tickets linked to the as-built serial, the warranty record and spares used.
-- Mirror: db/sql/1141_om_tickets_register.sql (kept identical).
-- Row G-6 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. In scope now as an addition (Ahmed: out of scope but yes, add it, 12:35:29). Links to As-Built, Contractors and the Warranty tracker (GR-4, link skipped until that register is merged; follow-up migration 1155 declares it). The next maintenance date feeds the expiry radar (14, 7, 1 days). Follow-ups named on this row: fault ticket SLA clock and auto-creating the next plan date after a completed visit. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('OmRowKind', 'O&M row kind', 'نوع سجل التشغيل', false, 'pending', false, 'Plan or fault ticket (G-6).'),
  ('OmSeverity', 'Fault severity', 'شدة العطل', false, 'pending', false, 'Severity of a fault ticket (G-6).'),
  ('OmStatus', 'O&M status', 'حالة التشغيل والصيانة', false, 'pending', false, 'Status of a plan or ticket (G-6).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('OmRowKind', 'Plan', 'Preventive-maintenance plan', 'خطة صيانة وقائية', 10),
  ('OmRowKind', 'Fault', 'Fault ticket', 'تذكرة عطل', 20),
  ('OmSeverity', 'Critical', 'Critical', 'حرج', 10),
  ('OmSeverity', 'Major', 'Major', 'كبير', 20),
  ('OmSeverity', 'Minor', 'Minor', 'بسيط', 30),
  ('OmStatus', 'Planned', 'Planned', 'مخطط', 10),
  ('OmStatus', 'Open', 'Open', 'مفتوح', 20),
  ('OmStatus', 'InProgress', 'In progress', 'قيد التنفيذ', 30),
  ('OmStatus', 'Done', 'Done', 'منفذ', 40),
  ('OmStatus', 'Cancelled', 'Cancelled', 'ملغى', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('om_tickets', 'O&M Plan & Fault Tickets', 'خطة التشغيل والصيانة وتذاكر الأعطال', 'om_tickets', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 225)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('om_tickets', 'row_kind', 'Kind', 'النوع', 'list_code', true, false, false, NULL, true, 'Row', 10, 'OmRowKind'),
  ('om_tickets', 'ref_no', 'Reference', 'المرجع', 'text', true, false, false, NULL, true, 'Row', 20, NULL),
  ('om_tickets', 'serial_no', 'As-Built Serial', 'الرقم التسلسلي', 'text', false, false, false, NULL, true, 'Row', 30, NULL),
  ('om_tickets', 'om_status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Row', 40, 'OmStatus'),
  ('om_tickets', 'interval_months', 'Interval (months)', 'الدورية (أشهر)', 'number', false, false, false, NULL, false, 'Plan', 50, NULL),
  ('om_tickets', 'next_due_date', 'Next Maintenance Due', 'موعد الصيانة القادم', 'date', false, false, false, NULL, true, 'Plan', 60, NULL),
  ('om_tickets', 'fault_date', 'Fault Date', 'تاريخ العطل', 'date', false, false, false, NULL, true, 'Fault', 70, NULL),
  ('om_tickets', 'severity', 'Severity', 'الشدة', 'list_code', false, false, false, NULL, true, 'Fault', 80, 'OmSeverity'),
  ('om_tickets', 'fault_text', 'Fault Description', 'وصف العطل', 'text', false, false, false, NULL, false, 'Fault', 90, NULL),
  ('om_tickets', 'closed_date', 'Closed', 'تاريخ الإغلاق', 'date', false, false, false, NULL, false, 'Fault', 100, NULL),
  ('om_tickets', 'spares_used', 'Spares Used', 'قطع الغيار', 'text', false, false, false, NULL, false, 'Spares', 110, NULL),
  ('om_tickets', 'spares_qty', 'Spares Quantity', 'كمية القطع', 'number', false, false, false, NULL, false, 'Spares', 120, NULL),
  ('om_tickets', 'as_built_record_id', 'As-Built Record', 'سجل كما نُفّذ', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('om_tickets', 'warranty_record_id', 'Warranty Record', 'سجل الضمان', 'text', false, false, false, NULL, false, 'Links', 140, NULL),
  ('om_tickets', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 150, NULL),
  ('om_tickets', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 160, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('om_tickets', 'Row', 'السجل', 10),
    ('om_tickets', 'Plan', 'الخطة', 20),
    ('om_tickets', 'Fault', 'العطل', 30),
    ('om_tickets', 'Spares', 'القطع', 40),
    ('om_tickets', 'Links', 'الروابط', 50),
    ('om_tickets', 'Remark', 'ملاحظة', 60)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-OM-TICKETS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "ref_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'om_tickets'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('om_tickets', 'registers', 47, '1141')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('om_tickets', 'as_built_record_id', 'as_built', NULL, true, ARRAY['code', 'name'], false, 500),
  ('om_tickets', 'warranty_record_id', 'warranty_dlp', NULL, true, ARRAY['warranty_kind', 'serial_no'], false, 501),
  ('om_tickets', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 502)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''om_tickets'', ''registers'', ''project'', 306, ''O&M Plan & Fault Tickets'', ''خطة التشغيل والصيانة وتذاكر الأعطال'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''om_tickets''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,om_tickets}', '{"field": "next_due_date", "lead_days": [14, 7, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'om_tickets');
