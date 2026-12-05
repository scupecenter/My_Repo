-- 4531_material_reconciliation_register: the Site Material Reconciliation and Delivery Confirmation register: issued versus installed versus returned per site with the variance and reason, and delivery confirmation at site (shortage, damage, proof, carrier).
-- Mirror: db/sql/4531_material_reconciliation_register.sql (kept identical).
-- Row GR-5 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Warehouse, As-Built and the contract quantities (G-1) by link, standing rule decGRR; no stock movement is copied. Tolerance percent and variance reasons are Settings lists. Follow-ups named on this row: computing issued and installed quantities from warehouse movements and as-built rows (derived columns), and opening an incident from a damaged delivery. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('MatRowKind', 'Material row kind', 'نوع سجل المواد', false, 'pending', false, 'Reconciliation or delivery confirmation (GR-5).'),
  ('MatVarianceReason', 'Variance reason', 'سبب الفرق', false, 'pending', false, 'Why issued and installed differ (GR-5).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('MatRowKind', 'Reconciliation', 'Reconciliation', 'مطابقة', 10),
  ('MatRowKind', 'Delivery', 'Delivery confirmation', 'تأكيد استلام', 20),
  ('MatVarianceReason', 'None', 'No variance', 'لا فرق', 10),
  ('MatVarianceReason', 'Wastage', 'Wastage', 'هدر', 20),
  ('MatVarianceReason', 'Damage', 'Damaged', 'تلف', 30),
  ('MatVarianceReason', 'Theft', 'Theft / loss', 'فقدان', 40),
  ('MatVarianceReason', 'Return', 'Pending return', 'مرتجع قيد التسليم', 50),
  ('MatVarianceReason', 'Count', 'Counting error', 'خطأ عد', 60),
  ('MatVarianceReason', 'Other', 'Other', 'أخرى', 70)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('material_reconciliation', 'Site Material Reconciliation & Delivery', 'مطابقة المواد وتأكيد الاستلام', 'material_reconciliation', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 228)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('material_reconciliation', 'row_kind', 'Kind', 'النوع', 'list_code', true, false, false, NULL, true, 'Row', 10, 'MatRowKind'),
  ('material_reconciliation', 'item_desc', 'Item', 'الصنف', 'text', true, false, false, NULL, true, 'Row', 20, NULL),
  ('material_reconciliation', 'unit', 'Unit', 'الوحدة', 'text', false, false, false, NULL, false, 'Row', 30, NULL),
  ('material_reconciliation', 'issued_qty', 'Issued', 'المصروف', 'number', false, false, false, NULL, true, 'Reconciliation', 40, NULL),
  ('material_reconciliation', 'installed_qty', 'Installed', 'المركّب', 'number', false, false, false, NULL, true, 'Reconciliation', 50, NULL),
  ('material_reconciliation', 'returned_qty', 'Returned', 'المرتجع', 'number', false, false, false, NULL, false, 'Reconciliation', 60, NULL),
  ('material_reconciliation', 'variance_qty', 'Variance', 'الفرق', 'number', false, false, false, NULL, true, 'Reconciliation', 70, NULL),
  ('material_reconciliation', 'variance_reason', 'Variance Reason', 'سبب الفرق', 'list_code', false, false, false, NULL, true, 'Reconciliation', 80, 'MatVarianceReason'),
  ('material_reconciliation', 'received_date', 'Received On', 'تاريخ الاستلام', 'date', false, false, false, NULL, true, 'Delivery', 90, NULL),
  ('material_reconciliation', 'received_qty', 'Received', 'المستلم', 'number', false, false, false, NULL, false, 'Delivery', 100, NULL),
  ('material_reconciliation', 'shortage_qty', 'Shortage', 'النقص', 'number', false, false, false, NULL, false, 'Delivery', 110, NULL),
  ('material_reconciliation', 'damage_qty', 'Damaged', 'التالف', 'number', false, false, false, NULL, false, 'Delivery', 120, NULL),
  ('material_reconciliation', 'carrier', 'Carrier', 'الناقل', 'text', false, false, false, NULL, false, 'Delivery', 130, NULL),
  ('material_reconciliation', 'proof_ref', 'Proof Reference', 'مرجع الإثبات', 'text', false, false, false, NULL, false, 'Delivery', 140, NULL),
  ('material_reconciliation', 'warehouse_record_id', 'Warehouse Record', 'سجل المخزن', 'text', false, false, false, NULL, false, 'Links', 150, NULL),
  ('material_reconciliation', 'as_built_record_id', 'As-Built Record', 'سجل كما نُفّذ', 'text', false, false, false, NULL, false, 'Links', 160, NULL),
  ('material_reconciliation', 'boq_record_id', 'Contract Quantity Line', 'بند كميات العقد', 'text', false, false, false, NULL, false, 'Links', 170, NULL),
  ('material_reconciliation', 'incident_record_id', 'Incident', 'الحادث', 'text', false, false, false, NULL, false, 'Links', 180, NULL),
  ('material_reconciliation', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 190, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('material_reconciliation', 'Row', 'السجل', 10),
    ('material_reconciliation', 'Reconciliation', 'المطابقة', 20),
    ('material_reconciliation', 'Delivery', 'الاستلام', 30),
    ('material_reconciliation', 'Links', 'الروابط', 40),
    ('material_reconciliation', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-MATERIAL-RECONCILIATION', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "row_kind", "item_desc"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'material_reconciliation'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('material_reconciliation', 'registers', 50, '4531')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('material_reconciliation', 'warehouse_record_id', 'warehouse', NULL, false, ARRAY['code', 'name'], false, 500),
  ('material_reconciliation', 'as_built_record_id', 'as_built', NULL, true, ARRAY['code', 'name'], false, 501),
  ('material_reconciliation', 'boq_record_id', 'contract_boq', NULL, false, ARRAY['boq_no', 'item_desc'], false, 502),
  ('material_reconciliation', 'incident_record_id', 'incidents', NULL, true, ARRAY['code', 'title'], false, 503)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''material_reconciliation'', ''registers'', ''project'', 309, ''Site Material Reconciliation & Delivery'', ''مطابقة المواد وتأكيد الاستلام'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''material_reconciliation''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''material_reconciliation''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''material_reconciliation''');
  END IF;
END $$;
