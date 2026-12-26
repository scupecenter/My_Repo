# Programs part 2 — dashboard, portfolio, steering scope

Programs are optional above projects. A project runs under a Portfolio
with no `pmo_programme_projects` link row; `project_id`, the registers and
Site Hub are unchanged. There is no parallel system, committee or
dashboard engine.

## Core contract consumed from part 1 (#4487, migration 999770)

- `pmo_programmes` (id, code, name_en, name_ar, status) — the only program
  model; no `programs` table, no `projects.program_id`
- `pmo_programme_projects` (programme_id, project_id, UNIQUE project_id) —
  the one link; unlinking deletes the link row only
- `pmo_programme_assignments` (programme_id, user_id, role_code) with
  `PROGRAM_MANAGER` / `PROGRAM_DIRECTOR` / `PROGRAM_SPONSOR` /
  `PROGRAM_COORDINATOR`, both halves required (assignment row and active
  engine assignment), FORCE RLS on the closed tables
- pmo-benefits figures through the part 1 benefits link

The closed `pmo_programme*` tables are read only through the definer scope
door `program_dashboard_scope_json` (999760, PUBLIC execute revoked): it
returns the programmes the caller can view with `my_role`, their project
links, and the ids of projects in programmes the caller cannot view (ids
only, excluded from totals, never relabelled standalone). Until part 1 is
merged, every endpoint answers 404 naming the missing core. This carrier
creates no program table and no position.

## Surfaces

- `GET /programs/portfolio` — leadership view: programs beside standalone
  projects (no link row) and O&M readiness when present. Totals are rolled
  from the deduplicated project list: every project counted exactly once,
  zero double count. A project of an invisible program is excluded
  entirely, never relabelled standalone.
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
  with `scope_type='program'` + `program_id` (migration 999760, real FK to
  `pmo_programmes`); the authority matrix (12705) decides PMO inside
  tolerance versus steering committee. No second committee, no new
  committee table.
- `POST /programs/:id/projects/:projectId/unlink` — deletes the
  `pmo_programme_projects` link row only; no project data is deleted.

## Permissions

`PROGRAM_MANAGER` sees only own program. `PROGRAM_DIRECTOR` inside the
authority-matrix ceiling. `PROGRAM_COORDINATOR` follow-up/reporting only
(no escalation, no unlink). Nothing here grants a bypass of RLS, custody,
FAC or `contract_owner` rules.

## Migration

999760 adds `scope_type` + `program_id` to `steering_submissions`
(check constraints, partial index, real FK to `pmo_programmes` — present
since 9690, so the key is unconditional), re-asserts FORCE RLS, and adds
the `program_scoped_role` / `program_dashboard_scope_json` /
`program_steering_escalate` / `program_project_unlink` definer doors with
PUBLIC execute revoked. It sorts before 999770 in lexicographic order,
which is safe: the FK target already exists and the doors check for the
999770 tables at call time. Mirror in `db/sql/` is byte-identical. No
DROP TRIGGER, no guard or baseline weakening.
