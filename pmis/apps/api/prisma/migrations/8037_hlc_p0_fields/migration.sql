-- Optical fiber (hlc) P0 fields (records review 2026-12-05, docs/plans/2026-12-05-hlc-p0-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/8037_hlc_p0_fields/migration.sql (byte-identical).
-- Route/cable detail, OTDR/test evidence, splitter/port identity, commercials, and fiber_status becomes the Settings list FiberStatus
-- (spec list:FiberStatus; the 056 catalogue is pending and open, so the wording already recorded keeps saving until the owner fixes the values in Settings).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('FiberStatus', 'Fiber status', 'حالة الألياف', false, 'pending', true, 'The optical fiber status (spec list:FiberStatus); open until the owner fixes the values in Settings (Q95).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('FiberMode', 'Fiber mode', 'نمط الألياف', false, 'confirmed', false, 'The fiber mode of a route (spec list: Single-mode, Multi-mode); editable in Settings.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT v.cat, v.code, v.en, v.ar, v.ord * 10
FROM (VALUES
  ('FiberMode', 'Single-mode', 'Single-mode', 'أحادي النمط', 1),
  ('FiberMode', 'Multi-mode', 'Multi-mode', 'متعدد الأنماط', 2)
) v(cat, code, en, ar, ord)
WHERE NOT EXISTS (SELECT 1 FROM list_values l WHERE l.catalogue_code = v.cat AND l.code = v.code);

-- The FiberStatus values are the 056 seeds (the old Master list: Requested, Pending, Received, Received (TBN), Through MW Link, No Fiber,
-- Cancelled) plus any wording already recorded (056 backfilled it). No new values here: the owner fixes the list in Settings (Q95).

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('hlc', 'service_order_ref',   'Service Order Ref',    'مرجع أمر الخدمة',      'text',   false, false, false, NULL, false, 'Request',               35, NULL),
  ('hlc', 'route_length_km',     'Route Length (km)',    'طول المسار (كم)',      'number', false, false, false, NULL, false, 'Installation and test', 62, NULL),
  ('hlc', 'cable_type',          'Cable Type',           'نوع الكابل',           'text',   false, false, false, NULL, false, 'Installation and test', 63, NULL),
  ('hlc', 'fiber_count',         'Fiber Count',          'عدد الألياف',          'number', false, false, false, NULL, false, 'Installation and test', 64, NULL),
  ('hlc', 'fiber_mode',          'Fiber Mode',           'نمط الألياف',          'list',   false, false, false, NULL, false, 'Installation and test', 65, 'FiberMode'),
  ('hlc', 'otdr_loss_db',        'OTDR Loss (dB)',       'فقد OTDR (ديسيبل)',    'number', false, false, false, NULL, false, 'Installation and test', 72, NULL),
  ('hlc', 'test_report_ref',     'Test Report Ref',      'مرجع تقرير الفحص',     'text',   false, false, false, NULL, false, 'Installation and test', 73, NULL),
  ('hlc', 'test_evidence_file',  'Test Evidence File',   'ملف نتائج الفحص',      'file',   false, false, false, NULL, false, 'Installation and test', 74, NULL),
  ('hlc', 'olt_port',            'OLT Port',             'منفذ OLT',             'text',   false, false, false, NULL, false, 'Installation and test', 75, NULL),
  ('hlc', 'splitter_ref',        'Splitter / Port',      'المقسم / المنفذ',      'text',   false, false, false, NULL, false, 'Installation and test', 76, NULL),
  ('hlc', 'service_cost',        'Service Cost (LYD)',   'كلفة الخدمة (د.ل)',    'number', false, false, false, NULL, false, 'Installation and test', 77, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- fiber_status: free text (list with NULL options) becomes the Settings list FiberStatus. Recorded values stay valid: the catalogue is open.
UPDATE register_fields
   SET field_type = 'list_code', list_catalogue = 'FiberStatus', options = NULL
 WHERE register_key = 'hlc' AND code = 'fiber_status';

SELECT tpl_sync_all();
