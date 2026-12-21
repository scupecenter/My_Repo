-- PMO register unification (Master decision 397, items 14): issues and quality stay ONE central register each,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride register_records/register_steps). Additive seeds only.
-- Mirror: apps/api/prisma/migrations/12611_pmo_unification_issues/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true,"mandatory_linkage":["project_ref","plan_item_ref","pmo_request_ref","responsible_user","due_date"],"project_isolation":"site_project_rls"}}'::jsonb
WHERE register_key IN ('issues','quality');

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('issues', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, true, 'PMO unification', 901, NULL),
  ('issues', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('issues', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('issues', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('issues', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('quality', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, true, 'PMO unification', 901, NULL),
  ('quality', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('quality', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('quality', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('quality', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- Mandatory means mandatory: due_date already exists on both registers (issues since the catalogue seed,
-- quality since its SLA slice), so the INSERT above is a no-op for it. Force required on all ten linkage
-- fields, pre-existing or new; reg_validate then refuses submission without the full linkage.
UPDATE register_fields
SET required = true,
    in_list = in_list OR code = 'project_ref'
WHERE register_key IN ('issues', 'quality')
  AND code IN ('project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_user', 'due_date');

SELECT tpl_sync_all();
