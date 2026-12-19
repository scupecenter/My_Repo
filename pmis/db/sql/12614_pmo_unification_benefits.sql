-- PMO register unification (Master decision 397, item(s) 20): benefits stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/12614_pmo_unification_benefits.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb
WHERE register_key IN ('benefits_realization','benefit_reviews');

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('benefits_realization', 'project_ref', 'Project', 'المشروع', 'text', false, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('benefits_realization', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('benefits_realization', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('benefits_realization', 'responsible_user', 'Responsible', 'المسؤول', 'user', false, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('benefits_realization', 'due_date', 'Due Date', 'المهلة', 'date', false, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('benefit_reviews', 'project_ref', 'Project', 'المشروع', 'text', false, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('benefit_reviews', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('benefit_reviews', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('benefit_reviews', 'responsible_user', 'Responsible', 'المسؤول', 'user', false, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('benefit_reviews', 'due_date', 'Due Date', 'المهلة', 'date', false, false, false, NULL, false, 'PMO unification', 905, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
