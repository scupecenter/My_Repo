-- 1130_contract_boq_register: the Contract Quantities (BOQ) register: the contracted quantity of each item per package, contractor and site type, the baseline that warehouse factors, progress weights, invoices and the dashboard progress and remaining cards read.
-- Mirror: db/sql/1130_contract_boq_register.sql (kept identical).
-- Row G-1 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new global register (contract_boq) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links to Contractors, Procurement and Warehouse. The consumers that read it (warehouse supplied/issued/remaining cards, as-built installed, invoices, dashboard progress) are named follow-ups: G-4 (cost baseline) reads the contract price and quantity from it; the warehouse and dashboard cards are wired in the follow-up PR on this row. Not applied: no existing register is changed and no permission is widened.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('BoqPackage', 'BOQ package', 'حزمة الكميات', false, 'pending', false, 'The contract package a BOQ line belongs to (G-1).'),
  ('BoqSiteType', 'BOQ site type', 'نوع الموقع للكميات', false, 'pending', false, 'The site type a BOQ line applies to (G-1).'),
  ('BoqUnit', 'BOQ unit', 'وحدة الكميات', false, 'pending', false, 'The unit of measure of a BOQ line (G-1).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('BoqPackage', 'Civil', 'Civil works', 'أعمال مدنية', 10),
  ('BoqPackage', 'Installation', 'Installation (TE)', 'التركيب (TE)', 20),
  ('BoqPackage', 'Power', 'Power (AC/DC)', 'الطاقة (AC/DC)', 30),
  ('BoqPackage', 'Fiber', 'Fiber (HLC)', 'الألياف (HLC)', 40),
  ('BoqPackage', 'Supply', 'Supply only', 'توريد فقط', 50),
  ('BoqPackage', 'Other', 'Other', 'أخرى', 60),
  ('BoqSiteType', 'NewTower', 'New tower', 'برج جديد', 10),
  ('BoqSiteType', 'ExistingTower', 'Existing tower', 'برج قائم', 20),
  ('BoqSiteType', 'Rooftop', 'Rooftop', 'سطح مبنى', 30),
  ('BoqSiteType', 'Indoor', 'Indoor / shelter', 'داخلي', 40),
  ('BoqSiteType', 'Any', 'Any site type', 'أي نوع', 50),
  ('BoqUnit', 'pcs', 'Piece', 'قطعة', 10),
  ('BoqUnit', 'set', 'Set', 'طقم', 20),
  ('BoqUnit', 'm', 'Meter', 'متر', 30),
  ('BoqUnit', 'm2', 'Square meter', 'متر مربع', 40),
  ('BoqUnit', 'm3', 'Cubic meter', 'متر مكعب', 50),
  ('BoqUnit', 'kg', 'Kilogram', 'كيلوغرام', 60),
  ('BoqUnit', 'lot', 'Lot', 'مقطوعية', 70)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('contract_boq', 'Contract Quantities (BOQ)', 'كميات العقد (BOQ)', 'contract_boq', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 215)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('contract_boq', 'boq_no', 'BOQ Line No.', 'رقم بند الكميات', 'text', true, false, false, NULL, true, 'Line', 10, NULL),
  ('contract_boq', 'item_desc', 'Item', 'البند', 'text', true, false, false, NULL, true, 'Line', 20, NULL),
  ('contract_boq', 'package', 'Package', 'الحزمة', 'list_code', true, false, false, NULL, true, 'Line', 30, 'BoqPackage'),
  ('contract_boq', 'site_type', 'Site Type', 'نوع الموقع', 'list_code', false, false, false, NULL, true, 'Line', 40, 'BoqSiteType'),
  ('contract_boq', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Contract', 50, NULL),
  ('contract_boq', 'contract_ref', 'Contract Ref.', 'مرجع العقد', 'text', false, false, false, NULL, false, 'Contract', 60, NULL),
  ('contract_boq', 'unit', 'Unit', 'الوحدة', 'list_code', true, false, false, NULL, true, 'Quantity', 70, 'BoqUnit'),
  ('contract_boq', 'contract_qty', 'Contract Quantity', 'الكمية التعاقدية', 'number', true, false, false, NULL, true, 'Quantity', 80, NULL),
  ('contract_boq', 'unit_price', 'Unit Price', 'سعر الوحدة', 'number', false, false, false, NULL, false, 'Quantity', 90, NULL),
  ('contract_boq', 'warehouse_item_id', 'Warehouse Item', 'صنف المخزن', 'text', false, false, false, NULL, false, 'Links', 100, NULL),
  ('contract_boq', 'procurement_record_id', 'Procurement Record', 'سجل المشتريات', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('contract_boq', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 120, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('contract_boq', 'Line', 'البند', 10),
    ('contract_boq', 'Contract', 'العقد', 20),
    ('contract_boq', 'Quantity', 'الكمية', 30),
    ('contract_boq', 'Links', 'الروابط', 40),
    ('contract_boq', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-CONTRACT-BOQ', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["boq_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'contract_boq'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('contract_boq', 'registers', 37, '1130')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links).
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
VALUES
  ('contract_boq', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('contract_boq', 'procurement_record_id', 'procurement', NULL, false, ARRAY['po_wo_no', 'pr_no'], false, 501)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''contract_boq'', ''registers'', ''project'', 296, ''Contract Quantities (BOQ)'', ''كميات العقد (BOQ)'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''contract_boq''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''contract_boq''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''contract_boq''');
  END IF;
END $$;
