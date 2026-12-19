-- As-built and meetings P1 fields (records review 2026-12-05, docs/plans/2026-12-05-asbuilt-meetings-p1-fields.md).
-- Additive data seeds; no table, no contract path. Mirror: apps/api/prisma/migrations/4141_asbuilt_meetings_p1_fields/migration.sql (byte-identical).
-- As-built: drawings file, revision, installer/tester/checker, acceptance-test values. Meetings: venue, times, chair, distribution.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('as_built', 'drawings_file',    'As-Built Drawings / Test Sheets', 'مخططات ومحاضر التسليم', 'file', false, false, false, NULL, false, 'TE submission', 400, NULL),
  ('as_built', 'revision_no',      'Revision No.',         'رقم المراجعة',        'text',   false, false, false, NULL, false, 'TE submission', 401, NULL),
  ('as_built', 'revision_date',    'Revision Date',        'تاريخ المراجعة',      'date',   false, true,  false, NULL, false, 'TE submission', 402, NULL),
  ('as_built', 'installer',        'Installer',            'المُركّب',            'user',   false, false, false, NULL, false, 'TE submission', 403, NULL),
  ('as_built', 'tester',           'Tester',               'الفاحص',              'user',   false, false, false, NULL, false, 'TE submission', 404, NULL),
  ('as_built', 'checker',          'Checker',              'المدقق',              'user',   false, false, false, NULL, false, 'TE submission', 405, NULL),
  ('as_built', 'vswr',             'VSWR',                 'VSWR',                'number', false, false, false, NULL, false, 'MW',            601, NULL),
  ('as_built', 'pim',              'PIM (dBc)',            'PIM (ديسيبل)',        'number', false, false, false, NULL, false, 'MW',            602, NULL),
  ('as_built', 'throughput_mbps',  'Throughput (Mbps)',    'السعة (ميغابت/ث)',    'number', false, false, false, NULL, false, 'MW',            603, NULL),
  ('meetings', 'venue',            'Venue / Location',     'مكان الاجتماع',       'text',   false, false, false, NULL, false, 'Meeting',        15, NULL),
  ('meetings', 'start_time',       'Start Time',           'وقت البدء',           'text',   false, false, false, NULL, false, 'Meeting',        12, NULL),
  ('meetings', 'end_time',         'End Time',             'وقت الانتهاء',        'text',   false, false, false, NULL, false, 'Meeting',        13, NULL),
  ('meetings', 'duration_minutes', 'Duration (minutes)',   'المدة (دقائق)',       'number', false, false, false, NULL, false, 'Meeting',        14, NULL),
  ('meetings', 'chair',            'Chair / Facilitator',  'رئيس الاجتماع',       'user',   false, false, false, NULL, false, 'Meeting',        36, NULL),
  ('meetings', 'distribution_list','Distribution List',    'قائمة التوزيع',       'text',   false, false, false, NULL, false, 'Minutes',        65, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
