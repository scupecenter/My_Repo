-- 1133_training_records_register: the Training and Competency register: induction and certificates per person with an expiry date and an expiry alert through the expiry radar.
-- Mirror: db/sql/1133_training_records_register.sql (kept identical).
-- Row G-8 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. The expiry date feeds the expiry radar (30, 14, 7 days). Follow-up named on this row (needs the owner to confirm because it touches task assignment rules): refuse assigning a task to a person whose certificate is expired. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('TrainingType', 'Training type', 'نوع التدريب', false, 'pending', false, 'The kind of training or certificate (G-8).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('TrainingType', 'Induction', 'Site induction', 'تعريف بالموقع', 10),
  ('TrainingType', 'Height', 'Work at height', 'العمل على المرتفعات', 20),
  ('TrainingType', 'Electrical', 'Electrical safety', 'السلامة الكهربائية', 30),
  ('TrainingType', 'FirstAid', 'First aid', 'الإسعافات الأولية', 40),
  ('TrainingType', 'Rigging', 'Rigging / lifting', 'الرفع والتحميل', 50),
  ('TrainingType', 'Driving', 'Defensive driving', 'القيادة الآمنة', 60),
  ('TrainingType', 'Other', 'Other', 'أخرى', 70)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('training_records', 'Training & Competency', 'التدريب والكفاءة', 'training_records', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 218)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('training_records', 'person', 'Person', 'الشخص', 'user', true, false, false, NULL, true, 'Person', 10, NULL),
  ('training_records', 'training_type', 'Training Type', 'نوع التدريب', 'list_code', true, false, false, NULL, true, 'Training', 20, 'TrainingType'),
  ('training_records', 'issued_date', 'Issued', 'تاريخ الإصدار', 'date', false, false, false, NULL, true, 'Training', 30, NULL),
  ('training_records', 'expiry_date', 'Expires', 'تاريخ الانتهاء', 'date', false, false, false, NULL, true, 'Training', 40, NULL),
  ('training_records', 'certificate_no', 'Certificate No.', 'رقم الشهادة', 'text', false, false, false, NULL, false, 'Training', 50, NULL),
  ('training_records', 'provider', 'Provider', 'الجهة المانحة', 'text', false, false, false, NULL, false, 'Training', 60, NULL),
  ('training_records', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 70, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('training_records', 'Person', 'الشخص', 10),
    ('training_records', 'Training', 'التدريب', 20),
    ('training_records', 'Remark', 'ملاحظة', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-TRAINING-RECORDS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["person", "training_type"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'training_records'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('training_records', 'registers', 40, '1133')
ON CONFLICT (key) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''training_records'', ''registers'', ''project'', 299, ''Training & Competency'', ''التدريب والكفاءة'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''training_records''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''training_records''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''training_records''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,training_records}', '{"field": "expiry_date", "lead_days": [30, 14, 7]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'training_records');
