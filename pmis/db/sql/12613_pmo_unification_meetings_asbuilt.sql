-- PMO register unification (Master decision 397, items 25+31): meetings and as-built stay ONE central register each,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride register_records/register_steps). Additive seeds only.
-- Mirror: apps/api/prisma/migrations/12613_pmo_unification_meetings_asbuilt/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb
WHERE register_key IN ('meetings','as_built');

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('meetings', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('meetings', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('meetings', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('meetings', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('meetings', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('as_built', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('as_built', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('as_built', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('as_built', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('as_built', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL)
ON CONFLICT (register_key, code) DO UPDATE SET required = true, is_active = true;

SELECT tpl_sync_all();
