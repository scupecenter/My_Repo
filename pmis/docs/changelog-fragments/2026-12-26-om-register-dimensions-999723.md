# O&M 4/8: shared-register dimensions and one custody scope (999723)

- `register_records` gains the shared dimensions `owning_unit`, `work_type`, `cost_class` and the
  work-order hierarchy `parent_work_order_id`, backfilled from record data, per-register defaults in
  Settings `om.register_dimensions`, and the creator's department; one trigger keeps them derived and
  refuses a parent that is not a work order or would close a cycle. No register is copied.
- One custody rule (`om_custody_visible`, Settings `om.custody_scope`, off by default, shadow mode
  available) is applied as a restrictive FORCE-RLS policy to registers and every platform surface:
  notifications, reports / Report Center, export, rules (alert/contractor/template/SLA/phase-gate/scenario/register rules, fires inheriting
  their rule's unit, runs), dashboard share links, QR labels/scans, Warehouse, projects/sites/tasks/
  calendars, automation, search, audit, documents, integrations,
  Connect and AI/Ask. The API reaches the same rule only through `src/common/custody-scope.ts`.
- Register list/detail/export reads return the dimensions and accept `owning_unit`, `work_type`,
  `cost_class` and `parent_work_order_id` filters; counts and totals use the same custody clause.
