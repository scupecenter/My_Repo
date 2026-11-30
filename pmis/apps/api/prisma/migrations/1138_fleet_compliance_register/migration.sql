-- 1138_fleet_compliance_register: the Fleet Compliance and Trip Log register: maintenance, registration and driver licence expiries (insurance and inspection dates already live on the vehicle record) with alerts, and distance and fuel per booking linked to the fuel advance and the site; a vehicle crash can be linked to an incident.
-- Mirror: db/sql/1137_fleet_compliance_register.sql (kept identical).
-- Row GR-6 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Car Dispatcher by link (standing rule decGRR): vehicles, bookings and fuel advances are linked, not copied. The vehicle record already holds insurance expiry, inspection date and permit expiry: those stay there and are not duplicated here; this register adds maintenance, registration and driver licence expiries and the trip log. Expiry dates feed the expiry radar (30, 14, 7 days). Follow-ups named on this row: a vehicle-use dashboard card, and turning a vehicle crash into an incident automatically. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('FleetRowKind', 'Fleet row kind', 'نوع سجل الأسطول', false, 'pending', false, 'Compliance document or trip (GR-6).'),
  ('FleetDocKind', 'Fleet document kind', 'نوع وثيقة الأسطول', false, 'pending', false, 'Which vehicle or driver document expires (GR-6).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('FleetRowKind', 'Compliance', 'Compliance document', 'وثيقة امتثال', 10),
  ('FleetRowKind', 'Trip', 'Trip', 'رحلة', 20),
  ('FleetDocKind', 'Maintenance', 'Maintenance due', 'موعد الصيانة', 10),
  ('FleetDocKind', 'Registration', 'Registration', 'التسجيل', 20),
  ('FleetDocKind', 'DriverLicense', 'Driver licence', 'رخصة السائق', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('fleet_compliance', 'Fleet Compliance & Trips', 'امتثال الأسطول والرحلات', 'fleet_compliance', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 223)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('fleet_compliance', 'row_kind', 'Kind', 'النوع', 'list_code', true, false, false, NULL, true, 'Row', 10, 'FleetRowKind'),
  ('fleet_compliance', 'vehicle_record_id', 'Vehicle / Booking', 'المركبة / الحجز', 'text', false, false, false, NULL, true, 'Row', 20, NULL),
  ('fleet_compliance', 'driver', 'Driver', 'السائق', 'user', false, false, false, NULL, true, 'Row', 30, NULL),
  ('fleet_compliance', 'doc_kind', 'Document', 'الوثيقة', 'list_code', false, false, false, NULL, true, 'Compliance', 40, 'FleetDocKind'),
  ('fleet_compliance', 'doc_no', 'Document No.', 'رقم الوثيقة', 'text', false, false, false, NULL, false, 'Compliance', 50, NULL),
  ('fleet_compliance', 'expiry_date', 'Expires', 'تاريخ الانتهاء', 'date', false, false, false, NULL, true, 'Compliance', 60, NULL),
  ('fleet_compliance', 'trip_date', 'Trip Date', 'تاريخ الرحلة', 'date', false, false, false, NULL, true, 'Trip', 70, NULL),
  ('fleet_compliance', 'distance_km', 'Distance (km)', 'المسافة (كم)', 'number', false, false, false, NULL, true, 'Trip', 80, NULL),
  ('fleet_compliance', 'fuel_l', 'Fuel (l)', 'الوقود (لتر)', 'number', false, false, false, NULL, false, 'Trip', 90, NULL),
  ('fleet_compliance', 'advance_record_id', 'Fuel Advance', 'سلفة الوقود', 'text', false, false, false, NULL, false, 'Links', 100, NULL),
  ('fleet_compliance', 'trip_site_code', 'Site Code', 'رمز الموقع', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('fleet_compliance', 'incident_record_id', 'Incident', 'الحادث', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('fleet_compliance', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('fleet_compliance', 'Row', 'السجل', 10),
    ('fleet_compliance', 'Compliance', 'الامتثال', 20),
    ('fleet_compliance', 'Trip', 'الرحلة', 30),
    ('fleet_compliance', 'Links', 'الروابط', 40),
    ('fleet_compliance', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-FLEET-COMPLIANCE', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["row_kind", "vehicle_record_id"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'fleet_compliance'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('fleet_compliance', 'registers', 45, '1138')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('fleet_compliance', 'vehicle_record_id', 'car_dispatcher', NULL, false, ARRAY['plate_no', 'vehicle_type'], false, 500),
  ('fleet_compliance', 'advance_record_id', 'financial_advances', NULL, false, ARRAY['po_wo_no', 'advance_kind'], false, 501),
  ('fleet_compliance', 'incident_record_id', 'incidents', NULL, false, ARRAY['code', 'title'], false, 502)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''fleet_compliance'', ''registers'', ''project'', 304, ''Fleet Compliance & Trips'', ''امتثال الأسطول والرحلات'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''fleet_compliance''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''fleet_compliance''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''fleet_compliance''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,fleet_compliance}', '{"field": "expiry_date", "lead_days": [30, 14, 7]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'fleet_compliance');
