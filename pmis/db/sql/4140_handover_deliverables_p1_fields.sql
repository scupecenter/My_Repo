-- Readiness & handover and deliverables P1 fields (records review 2026-12-05, docs/plans/2026-12-05-handover-deliverables-p1-fields.md).
-- Additive data seeds; no table, no contract path. Mirror: apps/api/prisma/migrations/4140_handover_deliverables_p1_fields/migration.sql (byte-identical).
-- Handover: open-snag count, HOTO package file, O&M acceptor as a user, acceptance conditions/exceptions, the receiving party.
-- Deliverables: submitter, reviewer, acceptor (users) and a revision number.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('readiness_handover', 'open_snags_count',      'Open Snags Count',        'عدد الملاحظات المفتوحة', 'number', false, false, false, NULL, false, 'O&M acceptance',  35,  NULL),
  ('readiness_handover', 'om_accepted_by_user',   'O&M Accepted By',         'قبول التشغيل والصيانة',  'user',   false, false, false, NULL, false, 'O&M acceptance',  65,  NULL),
  ('readiness_handover', 'acceptance_conditions', 'Acceptance Conditions',   'شروط القبول',            'text',   false, false, false, NULL, false, 'O&M acceptance',  72,  NULL),
  ('readiness_handover', 'acceptance_exceptions', 'Acceptance Exceptions',   'استثناءات القبول',       'text',   false, false, false, NULL, false, 'O&M acceptance',  74,  NULL),
  ('readiness_handover', 'receiving_party',       'Receiving Party',         'الجهة المستلمة',         'text',   false, false, false, NULL, false, 'O&M acceptance',  76,  NULL),
  ('readiness_handover', 'hoto_package_file',     'HOTO Package File',       'ملف حزمة التسليم',       'file',   false, false, false, NULL, false, 'HOTO package',     95,  NULL),
  ('deliverables', 'submitter',    'Submitted By',   'قُدّم بواسطة',   'user', false, false, false, NULL, false, 'Acceptance', 71, NULL),
  ('deliverables', 'reviewer',     'Reviewed By',    'رُوجع بواسطة',   'user', false, false, false, NULL, false, 'Acceptance', 72, NULL),
  ('deliverables', 'acceptor',     'Accepted By',    'قُبل بواسطة',    'user', false, false, false, NULL, false, 'Acceptance', 73, NULL),
  ('deliverables', 'revision_no',  'Revision No.',   'رقم المراجعة',   'text', false, false, false, NULL, false, 'Deliverable', 35, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
