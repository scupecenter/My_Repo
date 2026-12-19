-- PMO register unification (Master decision 397, item 12): contractor evaluation, performance and qualification stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: apps/api/prisma/migrations/12632_pmo_unification_contractor_evaluation/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb
WHERE register_key IN ('contractors');

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('contractors', 'project_ref', 'Project', 'المشروع', 'text', false, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('contractors', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('contractors', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('contractors', 'responsible_user', 'Responsible', 'المسؤول', 'user', false, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('contractors', 'due_date', 'Due Date', 'المهلة', 'date', false, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('contractors', 'evaluation_period_ref', 'Evaluation Period', 'فترة التقييم', 'text', false, false, false, NULL, false, 'PMO unification', 906, NULL),
  ('contractors', 'qualification_ref', 'Qualification', 'التأهيل', 'text', false, false, false, NULL, false, 'PMO unification', 907, NULL),
  ('contractors', 'performance_ref', 'Performance', 'الأداء', 'text', false, false, false, NULL, false, 'PMO unification', 908, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
