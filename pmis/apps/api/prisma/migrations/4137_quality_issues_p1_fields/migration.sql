-- Quality and issues P1 fields (records review 2026-12-05, docs/plans/2026-12-05-quality-issues-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/4137_quality_issues_p1_fields/migration.sql (byte-identical).
-- Quality: evidence file, re-inspection date, rework cost, inspector. Issues: priority, impact, escalation, evidence file.
-- severity/result/activity and issue_status are already Settings lists (056: Severity, QIResult, QCActivity, IssueStatus) - nothing to convert.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('IssuePriority', 'Issue priority', 'أولوية المشكلة', false, 'pending', true, 'Issue priority (records review P1); open until the owner fixes the values in Settings (Q95).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('IssuePriority', 'Low', 'Low', 'منخفضة', 10),
  ('IssuePriority', 'Medium', 'Medium', 'متوسطة', 20),
  ('IssuePriority', 'High', 'High', 'عالية', 30),
  ('IssuePriority', 'Critical', 'Critical', 'حرجة', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('quality', 'inspector',         'Inspector',          'المفتش',             'user',   false, false, false, NULL, false, 'Party',                  75,  NULL),
  ('quality', 'evidence_file',     'Evidence File',      'ملف الأدلة',         'file',   false, false, false, NULL, false, 'Description and severity', 65, NULL),
  ('quality', 'reinspection_date', 'Re-inspection Date', 'تاريخ إعادة الفحص',  'date',   false, false, false, NULL, false, 'Dates',                  95,  NULL),
  ('quality', 'rework_cost',       'Rework Cost (LYD)',  'كلفة إعادة العمل (د.ل)', 'number', false, false, false, NULL, false, 'Result and closure', 115, NULL),
  ('issues',  'priority',          'Priority',           'الأولوية',           'list_code', false, false, false, NULL, true, 'Issue',                18,  'IssuePriority'),
  ('issues',  'impact',            'Impact',             'التأثير',            'text',   false, false, false, NULL, false, 'Issue',                  19,  NULL),
  ('issues',  'escalated_to',      'Escalated To',       'صُعّدت إلى',         'user',   false, false, false, NULL, false, 'Ownership and dates',    22,  NULL),
  ('issues',  'escalation_date',   'Escalation Date',    'تاريخ التصعيد',      'date',   false, true,  false, NULL, false, 'Ownership and dates',    24,  NULL),
  ('issues',  'evidence_file',     'Evidence File',      'ملف الأدلة',         'file',   false, false, false, NULL, false, 'Issue',                  26,  NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
