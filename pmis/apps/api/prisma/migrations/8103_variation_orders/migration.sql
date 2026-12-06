-- 8103_variation_orders: Variation / Change Orders register. Additive only: no existing table, function, grant or permission changes.
-- Mirror: db/sql/8103_variation_orders.sql (kept identical to prisma/migrations/8103_variation_orders/migration.sql).
-- Governed register: approval levels, audit, region scope and Matrix permissions come from the register engine.
-- No grant is seeded (no permission widening); external activation stays off by default (no external channel is created).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('VoStatus', 'Variation status', 'حالة أمر التغيير', false, 'pending', false, 'Variation status list for variation_orders (Settings > Dropdown lists).'),
  ('VoType', 'Variation type', 'نوع التغيير', false, 'pending', false, 'Variation type list for variation_orders (Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('VoStatus', 'Draft', 'Draft', 'مسودة', 10),
  ('VoStatus', 'Submitted', 'Submitted', 'مُقدَّم', 20),
  ('VoStatus', 'ClientReview', 'Client review', 'مراجعة العميل', 30),
  ('VoStatus', 'Approved', 'Approved', 'معتمد', 40),
  ('VoStatus', 'Rejected', 'Rejected', 'مرفوض', 50),
  ('VoStatus', 'Implemented', 'Implemented', 'مُنفَّذ', 60),
  ('VoStatus', 'Closed', 'Closed', 'مغلق', 70),
  ('VoType', 'Addition', 'Addition', 'إضافة', 10),
  ('VoType', 'Omission', 'Omission', 'حذف', 20),
  ('VoType', 'Substitution', 'Substitution', 'استبدال', 30),
  ('VoType', 'RateChange', 'Rate change', 'تغيير سعر', 40),
  ('VoType', 'TimeExtension', 'Time extension', 'تمديد مدة', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('variation_orders', 'Variation / Change Orders', 'أوامر التغيير', 'variation_orders', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 8103)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('variation_orders', 'vo_no', 'Variation No.', 'رقم أمر التغيير', 'text', true, false, false, NULL, true, 'Variation', 10, NULL),
  ('variation_orders', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Variation', 20, NULL),
  ('variation_orders', 'description', 'Description', 'الوصف', 'text', false, false, false, NULL, false, 'Variation', 30, NULL),
  ('variation_orders', 'vo_type', 'Type', 'النوع', 'list_code', true, false, false, NULL, true, 'Variation', 40, 'VoType'),
  ('variation_orders', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Approval', 50, 'VoStatus'),
  ('variation_orders', 'boq_record_id', 'BOQ Record', 'سجل كميات العقد', 'text', false, false, false, NULL, true, 'Links', 60, NULL),
  ('variation_orders', 'boq_line_ref', 'BOQ Line Ref.', 'مرجع بند الكميات', 'text', false, false, false, NULL, true, 'Links', 70, NULL),
  ('variation_orders', 'qty_delta', 'Quantity Delta', 'فرق الكمية', 'number', false, false, false, NULL, false, 'Impact', 80, NULL),
  ('variation_orders', 'unit_price', 'Unit Price', 'سعر الوحدة', 'number', false, false, false, NULL, false, 'Impact', 90, NULL),
  ('variation_orders', 'cost_impact', 'Cost Impact', 'الأثر على التكلفة', 'number', true, false, false, NULL, true, 'Impact', 100, NULL),
  ('variation_orders', 'currency', 'Currency', 'العملة', 'text', false, false, false, NULL, true, 'Impact', 110, NULL),
  ('variation_orders', 'time_impact_days', 'Time Impact (days)', 'الأثر على المدة (أيام)', 'number', false, false, false, NULL, true, 'Impact', 120, NULL),
  ('variation_orders', 'baseline_ref', 'Baseline Ref.', 'مرجع خط الأساس', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('variation_orders', 'evm_ref', 'EVM Ref.', 'مرجع القيمة المكتسبة', 'text', false, false, false, NULL, false, 'Links', 140, NULL),
  ('variation_orders', 'client_approver', 'Client Approver', 'معتمد العميل', 'text', false, false, false, NULL, true, 'Approval', 150, NULL),
  ('variation_orders', 'approval_date', 'Approval Date', 'تاريخ الاعتماد', 'date', false, false, false, NULL, false, 'Approval', 160, NULL),
  ('variation_orders', 'expiry_date', 'Approval Expiry', 'انتهاء الاعتماد', 'date', false, false, false, NULL, true, 'Approval', 170, NULL),
  ('variation_orders', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 180, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('variation_orders', 'Variation', 'التغيير', 10),
    ('variation_orders', 'Impact', 'الأثر', 20),
    ('variation_orders', 'Approval', 'الاعتماد', 30),
    ('variation_orders', 'Links', 'الروابط', 40),
    ('variation_orders', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-VARIATION-ORDERS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["vo_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'variation_orders'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('variation_orders', 'registers', 8103, '8103')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false until the orphan check, like the older links); skipped if the target is not installed.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('variation_orders', 'boq_record_id', 'contract_boq', NULL, false, ARRAY['boq_no', 'item_desc'], false, 500)) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

DO $$
DECLARE def text;
  add text := E'\n    (''variation_orders'', ''registers'', ''project'', 8103, ''Variation / Change Orders'', ''أوامر التغيير'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''variation_orders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''variation_orders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''variation_orders''');
  END IF;
END $$;

UPDATE settings
   SET value = jsonb_set(value, '{registers,variation_orders}', '{"field": "expiry_date", "lead_days": [30, 14, 7]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'variation_orders');
