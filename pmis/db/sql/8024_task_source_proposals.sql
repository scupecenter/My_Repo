-- 8024_task_source_proposals (AUTO-G12). Mirror: db/sql/8024_task_source_proposals.sql (byte-identical).
--
-- Record-to-task creation for the other registers. Today reg_link_task and reg_complete_task act only where register_task_sources has an active row (0019, 0042).
-- The rows are already edited in Settings (0770: Settings > Registers > Task source rules). This migration adds proposed rows for registers that have none, seeded
-- INACTIVE (is_active = false), so nothing fires until the owner turns a row on. Every reader of the table filters on is_active (reg_link_task path, tpl_stream_tasks,
-- template checks, the task view), so an inactive row changes no behaviour. No new table, no new column, no new function, no permission change.
--
-- Proposed rows (task code <- register, date field), each added only when the register field is a date field and the task is defined:
--   D15 As-Built            <- as_built / as_built_date
--   E1  Ready for dismantle <- dismantle / rfd_date
--   E2  Dismantle           <- dismantle / work_end_date
--   D17 Launch, material reconciliation, HOTO package, O&M acceptance <- readiness_handover / hoto_package_actual_date
-- Registers with no date field that can close a task are not seeded; see docs/plans/specs/task-source-proposals.md for the decision list.
INSERT INTO register_task_sources (register_key, task_code, date_field, data_eq, data_in, sort_order, is_active)
SELECT v.register_key, v.task_code, v.date_field, '{}'::jsonb, '{}'::jsonb, v.sort_order, false
FROM (VALUES
  ('as_built',  'D15', 'as_built_date', 10),
  ('dismantle', 'E1',  'rfd_date',       10),
  ('dismantle', 'E2',  'work_end_date',  20),
  ('readiness_handover', 'D17', 'hoto_package_actual_date', 10)
) AS v(register_key, task_code, date_field, sort_order)
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = v.register_key AND f.code = v.date_field AND f.field_type = 'date')
  AND EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = v.task_code)
ON CONFLICT (register_key, task_code) DO NOTHING;
