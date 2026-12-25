# Programs part 2 — dashboard, portfolio, steering scope

Programs are optional above projects. A project runs under a Portfolio
with `program_id IS NULL`; `project_id`, the 43 registers and Site Hub are
unchanged. There is no parallel system, committee or dashboard engine.

## Core contract consumed from part 1 (`feat/programs-core`)

- `programs` (id, code, name_en, name_ar, status)
- `projects.program_id` nullable
- `program_assignments` (program_id, user_id, position) with
  `PROGRAM_MANAGER` / `PROGRAM_DIRECTOR` / `PROGRAM_COORDINATOR`
- pmo-benefits figures, FORCE RLS on program-scoped rows

Until that core is unioned in, every endpoint answers 404 naming the
missing core. This carrier creates no program table and no position.

## Surfaces

- `GET /programs/portfolio` — leadership view: programs beside standalone
  projects (`program_id IS NULL`) and O&M readiness when present. Totals
  are rolled from the deduplicated project list: every project counted
  exactly once, zero double count. A project of an invisible program is
  excluded entirely, never relabelled standalone.
- `GET /programs/:id/dashboard` — rollup only over the one dashboard
  engine's per-project figures: weighted progress, schedule health (SPI),
  CAPEX/OPEX planned vs actual, open risks/issues, PAC/DLP/FAC, O&M site
  readiness when present, pmo-benefits realization.
- `GET /programs/:id/platform-scope` — notifications, Report Center,
  export, rules, automation, search, audit, documents, integrations,
  Connect and AI/Ask on the same central engines scoped by `program_id`
  under FORCE RLS, zero parallel copies; AI/Ask `can_execute=false`,
  mandatory HITL.
- `POST /programs/:id/escalations` — cross-project / resource / budget /
  benefits-risk conflicts into the existing `steering_*` tables (12340)
  with `scope_type='program'` + `program_id` (migration 999760); the
  authority matrix (12705) decides PMO inside tolerance versus steering
  committee. No second committee, no new committee table.
- `POST /programs/:id/projects/:projectId/unlink` — clears
  `projects.program_id` only; no project data is deleted.

## Permissions

`PROGRAM_MANAGER` sees only own program. `PROGRAM_DIRECTOR` inside the
authority-matrix ceiling. `PROGRAM_COORDINATOR` follow-up/reporting only
(no escalation, no unlink). Nothing here grants a bypass of RLS, custody
(#4452), FAC or `contract_owner` rules.

## Migration

999760 adds `scope_type` + `program_id` to `steering_submissions`
(check constraints, partial index, FK to `programs` only when the core
table exists), re-asserts FORCE RLS, and adds the
`program_steering_escalate` / `program_project_unlink` definer doors.
Mirror in `db/sql/` is byte-identical. No DROP TRIGGER, no guard or
baseline weakening.
