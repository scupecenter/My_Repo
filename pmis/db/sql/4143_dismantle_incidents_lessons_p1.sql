-- Dismantle, incidents and lessons learned P1 fields (records review 2026-12-05, docs/plans/2026-12-05-dismantle-incidents-lessons-p1.md).
-- Additive data seeds; no table, no contract path. Mirror: apps/api/prisma/migrations/4143_dismantle_incidents_lessons_p1/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- Closed lists as Settings catalogues (every list field reads a catalogue: field-types.test.ts).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('DisposalMethod', 'Disposal method', 'طريقة التخلص', false, 'pending', true, 'How recovered material of a dismantled site is disposed of; open until the owner fixes the values in Settings.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('DisposalMethod', 'Scrap', 'Scrap', 'خردة', 10),
  ('DisposalMethod', 'Sale', 'Sale', 'بيع', 20),
  ('DisposalMethod', 'Return to warehouse', 'Return to warehouse', 'إعادة إلى المخزن', 30),
  ('DisposalMethod', 'Other', 'Other', 'أخرى', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('dismantle', 'rfd_file',             'RFD Document',           'مستند RFD',              'file',   false, false, false, NULL, false, 'RFD',       25, NULL),
  ('dismantle', 'recovered_materials',  'Recovered Materials',    'المواد المسترجعة',       'text',   false, false, false, NULL, false, 'Close',     72, NULL),
  ('dismantle', 'disposal_method',      'Disposal Method',        'طريقة التخلص',           'list',   false, false, false, NULL, false, 'Close', 74, 'DisposalMethod'),
  ('dismantle', 'dismantle_cost',       'Dismantle Cost (LYD)',   'كلفة الفك (د.ل)',        'number', false, false, false, NULL, false, 'Close',     76, NULL),
  ('dismantle', 'restoration_verified', 'Site Restoration Verified', 'التحقق من إعادة الموقع', 'yes_no', false, false, false, NULL, false, 'Close',  78, NULL),
  ('incidents', 'reporter',             'Reported By',            'المُبلّغ',               'user',   false, false, false, NULL, false, 'Incident',  15, NULL),
  ('incidents', 'location_detail',      'Location within Site',   'الموقع داخل الموقع',     'text',   false, false, false, NULL, false, 'Incident',  25, NULL),
  ('incidents', 'authority_ref',        'Authority Report Ref',   'مرجع بلاغ الجهات',       'text',   false, false, false, NULL, false, 'Incident',  26, NULL),
  ('incidents', 'evidence_file',        'Evidence File',          'ملف الأدلة',             'file',   false, false, false, NULL, false, 'Incident',  45, NULL),
  ('incidents', 'injured_names',        'Injured Persons',        'أسماء المصابين',         'text',   false, false, false, NULL, false, 'People and damage', 55, NULL),
  ('incidents', 'witness',              'Witnesses',              'الشهود',                 'text',   false, false, false, NULL, false, 'People and damage', 56, NULL),
  ('incidents', 'action_owner',         'Action Owner',           'مسؤول الإجراء',          'user',   false, false, false, NULL, false, 'Resolution', 82, NULL),
  ('incidents', 'action_due_date',      'Action Due Date',        'تاريخ استحقاق الإجراء',  'date',   false, false, false, NULL, false, 'Resolution', 84, NULL),
  ('lessons_learned', 'lesson_owner',         'Lesson Owner',          'مالك الدرس',            'user',     false, false, false, NULL, false, 'Follow-up', 72, NULL),
  ('lessons_learned', 'action_due_date',      'Action Due Date',       'تاريخ استحقاق الإجراء', 'date',     false, false, false, NULL, false, 'Follow-up', 74, NULL),
  ('lessons_learned', 'applied_to_sites',     'Applied to Sites',      'المواقع المطبقة عليها', 'multi_site', false, false, false, NULL, false, 'Follow-up', 82, NULL),
  ('lessons_learned', 'effectiveness_checked','Effectiveness Checked', 'تم التحقق من الفعالية', 'yes_no',   false, false, false, NULL, false, 'Follow-up', 84, NULL),
  ('lessons_learned', 'evidence_file',        'Evidence File',         'ملف الأدلة',            'file',     false, false, false, NULL, false, 'Follow-up', 86, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
