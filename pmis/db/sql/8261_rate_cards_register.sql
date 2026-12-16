-- 8261_rate_cards_register: the Rate Cards register (FT2-07): the agreed unit rates of a contractor or supplier for an item, with the period they are valid, so a price is looked up instead of retyped.
-- Mirror: db/sql/8261_rate_cards_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening); the Matrix row is empty in the seed.
-- Rollout: Applies to: a new global register (rate_cards) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links. Does not apply: no workflow, no dashboard card, no automation and no existing register changes. Off by default for everyone until the admin gives the module out.
-- Rebase note (2026-12-16, onto current main): register sort_order 225 is still free on main and is kept; the nav ord, data-reset ord and link sort_orders were moved to values beyond those already used on main (nav 42->70, data-reset 298->320, links 2980-2982->3010-3012) because the original values were taken by registers merged since this branch was cut.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('RateBasis', 'Rate basis', 'أساس السعر', false, 'pending', false, 'Rate basis (FT2-07).'),
  ('RateStatus', 'Rate status', 'حالة السعر', false, 'pending', false, 'Rate status (FT2-07).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('RateBasis', 'Contract', 'Contract rate', 'سعر العقد', 10),
  ('RateBasis', 'Tender', 'Tender rate', 'سعر العطاء', 20),
  ('RateBasis', 'Quote', 'Quotation', 'عرض سعر', 30),
  ('RateBasis', 'Daywork', 'Daywork rate', 'سعر اليومية', 40),
  ('RateStatus', 'Active', 'Active', 'ساري', 10),
  ('RateStatus', 'Expired', 'Expired', 'منتهٍ', 20),
  ('RateStatus', 'Superseded', 'Superseded', 'تم استبداله', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('rate_cards', 'Rate Cards', 'قوائم الأسعار', 'rate_cards', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 225)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('rate_cards', 'rate_no', 'Rate No.', 'رقم السعر', 'text', true, false, false, NULL, true, 'Rate', 10, NULL),
  ('rate_cards', 'item_desc', 'Item', 'البند', 'text', true, false, false, NULL, true, 'Rate', 20, NULL),
  ('rate_cards', 'package', 'Package', 'الحزمة', 'list_code', false, false, false, NULL, true, 'Rate', 30, 'BoqPackage'),
  ('rate_cards', 'unit', 'Unit', 'الوحدة', 'list_code', true, false, false, NULL, true, 'Rate', 40, 'BoqUnit'),
  ('rate_cards', 'rate', 'Unit Rate', 'سعر الوحدة', 'number', true, false, false, NULL, true, 'Rate', 50, NULL),
  ('rate_cards', 'rate_basis', 'Rate Basis', 'أساس السعر', 'list_code', false, false, false, NULL, true, 'Rate', 60, 'RateBasis'),
  ('rate_cards', 'status', 'Status', 'الحالة', 'list_code', false, false, false, NULL, true, 'Validity', 70, 'RateStatus'),
  ('rate_cards', 'valid_from', 'Valid From', 'ساري من', 'date', true, false, false, NULL, true, 'Validity', 80, NULL),
  ('rate_cards', 'valid_to', 'Valid To', 'ساري حتى', 'date', false, false, false, NULL, true, 'Validity', 90, NULL),
  ('rate_cards', 'contractor_record_id', 'Contractor / Supplier', 'المقاول / المورد', 'text', false, false, false, NULL, true, 'Links', 100, NULL),
  ('rate_cards', 'boq_record_id', 'Contract BOQ Line', 'بند كميات العقد', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('rate_cards', 'tender_record_id', 'Tender', 'العطاء', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('rate_cards', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('rate_cards', 'Rate', 'السعر', 10),
    ('rate_cards', 'Validity', 'الصلاحية', 20),
    ('rate_cards', 'Links', 'الروابط', 30),
    ('rate_cards', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-RATE-CARDS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["rate_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'rate_cards'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('rate_cards', 'registers', 70, '8261')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false, like the older links; switched on in Settings > Register links after the orphan check). A row is written only when the target register exists.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('rate_cards', 'contractor_record_id', 'contractors', NULL::text, false, ARRAY['contractor_name', 'team_name']::text[], false, 3010),
  ('rate_cards', 'boq_record_id', 'contract_boq', NULL::text, false, ARRAY['boq_no', 'item_desc']::text[], false, 3011),
  ('rate_cards', 'tender_record_id', 'tenders', NULL::text, false, ARRAY['tender_no', 'title']::text[], false, 3012)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''rate_cards'', ''registers'', ''project'', 320, ''Rate Cards'', ''قوائم الأسعار'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''rate_cards''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''rate_cards''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''rate_cards''');
  END IF;
END $$;
