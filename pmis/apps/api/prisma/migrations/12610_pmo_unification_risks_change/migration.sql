-- PMO register unification (Master decision 397, items 13+15): risks and change control stay ONE central register each,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride register_records/register_steps). Additive seeds only.
-- Mirror: apps/api/prisma/migrations/12610_pmo_unification_risks_change/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb
WHERE register_key IN ('risks','change_control');

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('risks', 'project_ref', 'Project', 'المشروع', 'text', false, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('risks', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('risks', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('risks', 'responsible_user', 'Responsible', 'المسؤول', 'user', false, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('risks', 'due_date', 'Due Date', 'المهلة', 'date', false, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('change_control', 'project_ref', 'Project', 'المشروع', 'text', false, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('change_control', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('change_control', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('change_control', 'responsible_user', 'Responsible', 'المسؤول', 'user', false, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('change_control', 'due_date', 'Due Date', 'المهلة', 'date', false, false, false, NULL, false, 'PMO unification', 905, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
