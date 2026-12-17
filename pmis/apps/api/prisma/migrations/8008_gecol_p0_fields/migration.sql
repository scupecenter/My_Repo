-- Grid power P0 fields (records review 2026-12-05, docs/plans/2026-12-05-gecol-p0-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/8008_gecol_p0_fields/migration.sql (byte-identical).
-- Capacity (kW/kVA/voltage/phase), utility references, meter details, costs, an evidence file, the contractor as a register link,
-- and the register's own status as a Settings list (pending, open: values the owner fixes in Settings).
SELECT set_config('app.region_ids', '*', true);

-- Closed lists as Settings catalogues (every list field reads a catalogue: field-types.test.ts).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('PhaseType', 'Electrical phase', 'الأطوار الكهربائية', false, 'confirmed', false, 'Phase of a utility connection; editable in Settings.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('PhaseType', 'Single-phase', 'Single-phase', 'أحادي الطور', 10),
  ('PhaseType', 'Three-phase', 'Three-phase', 'ثلاثي الأطوار', 20)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('GecolStatus', 'Grid power status', 'حالة كهرباء الشبكة', false, 'pending', true, 'The grid power record own status (records review P0); open until the owner fixes the values in Settings.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('GecolStatus', 'InProgress', 'In progress', 'قيد التنفيذ', 10),
  ('GecolStatus', 'WaitingOnUtility', 'Waiting on the utility', 'بانتظار شركة الكهرباء', 20),
  ('GecolStatus', 'Rejected', 'Rejected', 'مرفوض', 30),
  ('GecolStatus', 'Cancelled', 'Cancelled', 'ملغي', 40),
  ('GecolStatus', 'Energized', 'Energized', 'مُشغّل', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('gecol', 'gecol_status',        'Grid Power Status',               'حالة كهرباء الشبكة',              'list_code', false, false, false, NULL, true,  'Request',            5,   'GecolStatus'),
  ('gecol', 'application_no',      'Utility Application No.',    'رقم طلب الكهرباء',        'text',      false, false, false, NULL, false, 'Request',            15,  NULL),
  ('gecol', 'quote_ref',           'Quotation / Calculation Ref','مرجع العرض / الحساب',     'text',      false, false, false, NULL, false, 'Request',            16,  NULL),
  ('gecol', 'utility_account_no',  'Utility Account No.',        'رقم حساب المشترك',        'text',      false, false, false, NULL, false, 'Request',            17,  NULL),
  ('gecol', 'contractor_party',    'Contractor',                 'المقاول',                 'text',      false, false, false, NULL, false, 'Request',            35,  NULL),
  ('gecol', 'capacity_kw',         'Requested Capacity (kW)',    'القدرة المطلوبة (ك.و)',   'number',    false, false, false, NULL, false, 'Survey and layout',  45,  NULL),
  ('gecol', 'capacity_kva',        'Connection Capacity (kVA)',  'قدرة الربط (ك.ف.أ)',      'number',    false, false, false, NULL, false, 'Survey and layout',  46,  NULL),
  ('gecol', 'voltage_level',       'Voltage Level',              'مستوى الجهد',             'text',      false, false, false, NULL, false, 'Survey and layout',  47,  NULL),
  ('gecol', 'phase_type',          'Phase',                      'الأطوار',                 'list',      false, false, false, NULL, false, 'Survey and layout', 48, 'PhaseType'),
  ('gecol', 'connection_fee',      'Connection Fee (LYD)',       'رسوم الربط (د.ل)',        'number',    false, false, false, NULL, false, 'Notice and works',   85,  NULL),
  ('gecol', 'deposit',             'Deposit (LYD)',              'التأمين (د.ل)',           'number',    false, false, false, NULL, false, 'Notice and works',   86,  NULL),
  ('gecol', 'payment_ref',         'Payment Reference',          'مرجع الدفع',              'text',      false, false, false, NULL, false, 'Notice and works',   87,  NULL),
  ('gecol', 'evidence_file',       'Evidence File',              'ملف المستندات',           'file',      false, false, false, NULL, false, 'Acceptance',         115, NULL),
  ('gecol', 'meter_type',          'Meter Type',                 'نوع العداد',              'text',      false, false, false, NULL, false, 'Meter and power-on', 125, NULL),
  ('gecol', 'meter_tariff',        'Meter Tariff',               'تعرفة العداد',            'text',      false, false, false, NULL, false, 'Meter and power-on', 126, NULL),
  ('gecol', 'meter_reading_start', 'Meter Reading at Power-On',  'قراءة العداد عند التشغيل','number',    false, false, false, NULL, false, 'Meter and power-on', 127, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- The contractor as a link to the contractors register (a company), shown as its name and contract reference; a hint, not enforced.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'gecol', 'contractor_party', 'contractors', 'company', false, ARRAY['contractor_name', 'contract_ref'], false, 1360
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'gecol')
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors')
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
