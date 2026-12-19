-- PMO register unification (Master decision 397, items 7+8+9): warehouse, stock movement and stocktake
-- stay ONE central register under PMO, two perspectives (PMO sees all allowed; a project sees only its
-- allocated stock/movements/counts, filtered server- and database-side). No second register, no balance mixing.
-- Mandatory linkage: project + plan item + unified request + responsible + due date + movement source/destination + stocktake.
-- Mirror: apps/api/prisma/migrations/12614_pmo_unification_warehouse/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);
UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb
WHERE register_key IN ('warehouse');
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warehouse', 'project_ref', 'Project', 'المشروع', 'text', false, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('warehouse', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('warehouse', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('warehouse', 'responsible_user', 'Responsible', 'المسؤول', 'user', false, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('warehouse', 'due_date', 'Due Date', 'المهلة', 'date', false, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('warehouse', 'movement_source_ref', 'Movement Source', 'مصدر الحركة', 'text', false, false, false, NULL, false, 'PMO unification', 906, NULL),
  ('warehouse', 'movement_destination_ref', 'Movement Destination', 'وجهة الحركة', 'text', false, false, false, NULL, false, 'PMO unification', 907, NULL),
  ('warehouse', 'stocktake_ref', 'Stocktake', 'الجرد', 'text', false, false, false, NULL, false, 'PMO unification', 908, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
SELECT tpl_sync_all();
