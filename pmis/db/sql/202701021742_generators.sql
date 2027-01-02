-- 202701021742_generators (FT2-11): generator register and run/fuel/service tracking, built on the existing Tools & Equipment register (0597).
-- Mirror: apps/api/prisma/migrations/202701021742_generators/migration.sql (kept identical).
--
--   1. Category value Generator, due kind value Service (Settings > Dropdown lists), and a new list GeneratorFuel (diesel, petrol, gas, hybrid).
--   2. Seven optional fields on tools_equipment, in a new section Generator: rated kVA, fuel type, run hours (actual), fuel level %, service interval (hours),
--      hours at last service, next service due date. Other equipment ignores them.
--   3. The next due date keeps feeding the expiry radar (0597): a generator uses due kind Service and its next service date in next_due_date.
-- No new table, grant, permission key or endpoint. The register, its template, matrix row, reset part and radar entry are the existing ones.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('GeneratorFuel', 'Generator fuel', 'وقود المولد', false, 'pending', false, 'The fuel a generator in the Tools & Equipment register runs on (FT2-11).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('EquipmentCategory', 'Generator', 'Generator', 'مولد كهربائي', 35),
  ('EquipmentDueKind',  'Service',   'Service',   'صيانة دورية',  30),
  ('GeneratorFuel', 'Diesel', 'Diesel', 'ديزل',   10),
  ('GeneratorFuel', 'Petrol', 'Petrol', 'بنزين',  20),
  ('GeneratorFuel', 'Gas',    'Gas',    'غاز',    30),
  ('GeneratorFuel', 'Hybrid', 'Hybrid (battery and generator)', 'هجين (بطارية ومولد)', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('tools_equipment', 'gen_kva',              'Rated Power (kVA)',        'القدرة المقدرة (kVA)',        'number',    false, false, false, NULL, false, 'Generator', 131, NULL),
  ('tools_equipment', 'gen_fuel',             'Fuel Type',                'نوع الوقود',                  'list_code', false, false, false, NULL, false, 'Generator', 132, 'GeneratorFuel'),
  ('tools_equipment', 'gen_run_hours',        'Run Hours',                'ساعات التشغيل',               'number',    false, true,  false, NULL, true,  'Generator', 133, NULL),
  ('tools_equipment', 'gen_fuel_pct',         'Fuel Level (%)',           'مستوى الوقود (%)',            'number',    false, true,  false, NULL, false, 'Generator', 134, NULL),
  ('tools_equipment', 'gen_service_interval', 'Service Interval (hours)', 'فترة الصيانة (ساعات)',        'number',    false, false, false, NULL, false, 'Generator', 135, NULL),
  ('tools_equipment', 'gen_last_service_hours','Run Hours at Last Service','ساعات التشغيل عند آخر صيانة','number',    false, true,  false, NULL, false, 'Generator', 136, NULL),
  ('tools_equipment', 'gen_next_service_date','Next Service Date',        'تاريخ الصيانة القادم',        'date',      false, false, false, NULL, false, 'Generator', 137, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT 'tools_equipment', 'Generator', 'المولد', 35
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = 'tools_equipment' AND s.name_en = 'Generator');
