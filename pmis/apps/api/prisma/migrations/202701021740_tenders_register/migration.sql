-- 202701021740_tenders_register: the Bids & Tenders register (FT2-06): the tender or bid package of the project: what is tendered, who was invited, the bids received, the evaluation and the award, linked to the contractor who won and the procurement record it becomes.
-- Mirror: db/sql/202701021740_tenders_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening); the Matrix row is empty in the seed.
-- Rollout: Applies to: a new global register (tenders) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links. Does not apply: no workflow, no dashboard card, no automation and no existing register changes. Off by default for everyone until the admin gives the module out.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('TenderType', 'Tender type', 'نوع العطاء', false, 'pending', false, 'Tender type (FT2-06).'),
  ('TenderStatus', 'Tender status', 'حالة العطاء', false, 'pending', false, 'Tender status (FT2-06).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('TenderType', 'Open', 'Open tender', 'عطاء مفتوح', 10),
  ('TenderType', 'Limited', 'Limited (invited) tender', 'عطاء محدود (بدعوة)', 20),
  ('TenderType', 'Direct', 'Direct award', 'إسناد مباشر', 30),
  ('TenderType', 'Framework', 'Framework call-off', 'طلب ضمن اتفاقية إطارية', 40),
  ('TenderStatus', 'Draft', 'Draft', 'مسودة', 10),
  ('TenderStatus', 'Issued', 'Issued', 'صادر', 20),
  ('TenderStatus', 'Evaluating', 'Under evaluation', 'قيد التقييم', 30),
  ('TenderStatus', 'Awarded', 'Awarded', 'تمت الترسية', 40),
  ('TenderStatus', 'Cancelled', 'Cancelled', 'ملغى', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('tenders', 'Bids & Tenders', 'العطاءات والمناقصات', 'tenders', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 221)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('tenders', 'tender_no', 'Tender No.', 'رقم العطاء', 'text', true, false, false, NULL, true, 'Tender', 10, NULL),
  ('tenders', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Tender', 20, NULL),
  ('tenders', 'tender_type', 'Tender Type', 'نوع العطاء', 'list_code', true, false, false, NULL, true, 'Tender', 30, 'TenderType'),
  ('tenders', 'package', 'Package', 'الحزمة', 'list_code', false, false, false, NULL, true, 'Tender', 40, 'BoqPackage'),
  ('tenders', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Tender', 50, 'TenderStatus'),
  ('tenders', 'issue_date', 'Issue Date', 'تاريخ الإصدار', 'date', false, false, false, NULL, true, 'Dates', 60, NULL),
  ('tenders', 'closing_date', 'Closing Date', 'تاريخ الإغلاق', 'date', true, false, false, NULL, true, 'Dates', 70, NULL),
  ('tenders', 'evaluation_date', 'Evaluation Date', 'تاريخ التقييم', 'date', false, false, false, NULL, false, 'Dates', 80, NULL),
  ('tenders', 'estimated_value', 'Estimated Value', 'القيمة التقديرية', 'number', false, false, false, NULL, false, 'Bids', 90, NULL),
  ('tenders', 'invited_count', 'Bidders Invited', 'عدد المدعوين', 'number', false, false, false, NULL, false, 'Bids', 100, NULL),
  ('tenders', 'bids_received', 'Bids Received', 'العطاءات المستلمة', 'number', false, false, false, NULL, true, 'Bids', 110, NULL),
  ('tenders', 'lowest_bid', 'Lowest Bid', 'أقل عطاء', 'number', false, false, false, NULL, false, 'Bids', 120, NULL),
  ('tenders', 'awarded_contractor_record_id', 'Awarded Contractor', 'المقاول المرسى عليه', 'text', false, false, false, NULL, true, 'Award', 130, NULL),
  ('tenders', 'award_value', 'Award Value', 'قيمة الترسية', 'number', false, false, false, NULL, false, 'Award', 140, NULL),
  ('tenders', 'award_date', 'Award Date', 'تاريخ الترسية', 'date', false, false, false, NULL, false, 'Award', 150, NULL),
  ('tenders', 'procurement_record_id', 'Procurement Record', 'سجل المشتريات', 'text', false, false, false, NULL, false, 'Award', 160, NULL),
  ('tenders', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 170, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('tenders', 'Tender', 'العطاء', 10),
    ('tenders', 'Dates', 'التواريخ', 20),
    ('tenders', 'Bids', 'العطاءات المستلمة', 30),
    ('tenders', 'Award', 'الترسية', 40),
    ('tenders', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-TENDERS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["tender_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'tenders'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('tenders', 'registers', 41, '8260')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false, like the older links; switched on in Settings > Register links after the orphan check). A row is written only when the target register exists.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('tenders', 'awarded_contractor_record_id', 'contractors', NULL::text, false, ARRAY['contractor_name', 'team_name']::text[], false, 2970),
  ('tenders', 'procurement_record_id', 'procurement', NULL::text, false, ARRAY['po_wo_no', 'pr_no']::text[], false, 2971)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''tenders'', ''registers'', ''project'', 297, ''Bids & Tenders'', ''العطاءات والمناقصات'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''tenders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''tenders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''tenders''');
  END IF;
END $$;
