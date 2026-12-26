# Programs part 2 — dashboard, portfolio, steering scope

Programs are optional above projects. A project runs under a Portfolio
with no `pmo_programme_projects` link row; `project_id`, the registers and
Site Hub are unchanged. There is no parallel system, committee or
dashboard engine. Display is Programs/البرامج (menu, `/programs`, API);
internal names stay `pmo_programmes` / `programme_id`.

## Core contract consumed from part 1 (#4487, migration 999770)

- `pmo_programmes` (id, portfolio_id, code, name_en, name_ar, status) —
  the only program model; no `programs` table, no `projects.program_id`
- `pmo_programme_projects` (programme_id, project_id, UNIQUE project_id) —
  the one link; unlinking deletes the link row only, through the one
  core door `pmo_programme_project_remove`
- `pmo_programme_assignments` (programme_id, user_id, role_code) with
  `PROGRAM_MANAGER` / `PROGRAM_DIRECTOR` / `PROGRAM_SPONSOR` /
  `PROGRAM_COORDINATOR`, both halves required (assignment row and active
  engine assignment), FORCE RLS on the closed tables
- programme benefits through the `pmo_programme_benefits` link and the
  core rollup door `pmo_programme_rollup` (each benefit in at most one
  programme, counted once)
- platform scope through the core door `pmo_programme_scope_json`
  (real `project_ids` per central service)

The closed `pmo_programme*` tables are read only through definer doors
(`program_dashboard_scope_json` 999760, PUBLIC execute revoked): it
returns the programmes the caller can view with `my_role`, their project
links with project identity, and the ids of projects in programmes the
caller cannot view (ids only, excluded from totals, never relabelled
standalone). Part 1 core (#4487, items 3/189) is unioned into this
carrier: `/programs` is the leadership portfolio, `/programs/admin` is
the core administration screen, one `api/programs.ts` carries both hook
sets, and OpenAPI/schema carry both path sets. Reads stay off until an
admin enables
`programmes.enabled` + `programmes.rollup_enabled` (9690 settings, OFF
by default), writes need `programmes.enabled`. This carrier creates no
program table and no position.

## Surfaces

- `GET /programs/portfolio` — leadership view: programs beside standalone
  projects (no link row). Totals are rolled from the deduplicated project
  list: every project counted exactly once, zero double count. A project
  of an invisible program is excluded entirely, never relabelled
  standalone. Figures are caller-scoped (dashboard regions/projects and
  the caller's register regions); `sources` names every figure's origin.
- `GET /programs/:id/dashboard` — rollup only over the one dashboard
  engine's per-project figures (weighted progress, SPI) plus real
  registers: budget from `finance.budgets` site lines + invoices
  register actuals split by `pmo_budget_cost_class` (unclassified lines
  stay unclassified, party lines are not project-attributable), open
  risks/issues from `register_records` by site project, programme
  benefits from the core rollup door. PAC/DLP/FAC and O&M readiness are
  real figures from the `program_acceptance_json` door (999760):
  custody_transfers + accepted handover_batches/items and GO/READY
  handover_readiness when the O&M custody carriers are present,
  otherwise the warranty_dlp register (SiteDlp PAC start, FAC date, open
  DLP) and readiness_handover O&M acceptance dates already on main, by
  site project and caller register regions. Null only when the caller
  holds no view of the owning register in any region — never invented
  zeros. The service reaches the database only through DbCallService.
- `GET /programs/:id/platform-scope` — the core scope door answer:
  notifications, Report Center, export, rules, automation, search,
  audit, documents, integrations, Connect and AI/Ask on the same central
  engines filtered by the programme's real `project_ids` under FORCE
  RLS, zero parallel copies; AI/Ask `can_execute=false`, mandatory HITL,
  externals blocked.
- `POST /programs/:id/escalations` — cross-project / resource / budget /
  benefits-risk conflicts into the existing `steering_*` tables (12340)
  with `scope_type='program'` + `programme_id` (migration 999760, real
  FK to `pmo_programmes`, item 32); the committee must be global or
  scoped to the programme's own Portfolio, `portfolio_id` comes from the
  programme (never the caller), and the submission is stamped by a
  one-time audited nonce, never by title guessing. The authority matrix
  (12705) decides PMO inside tolerance versus steering committee. No
  second committee, no new committee table.
- `POST /programs/:id/projects/:projectId/unlink` — the core door
  deletes the `pmo_programme_projects` link row only; no project data
  is deleted; an invisible programme answers 404, a coordinator 403.

## Permissions

`PROGRAM_MANAGER` sees only own program. `PROGRAM_DIRECTOR` inside the
authority-matrix ceiling. `PROGRAM_COORDINATOR` follow-up/reporting only
(no escalation, no unlink). Register aggregates follow the caller's
regions of each register (no view anywhere = `null`). Nothing here
grants a bypass of RLS, custody, FAC or `contract_owner` rules.

## Migration

999760 adds `scope_type` + `programme_id` to `steering_submissions`
(check constraints, partial index, real FK to `pmo_programmes` —
present since 9690, so the key is unconditional, `ON DELETE RESTRICT`
so steering history is never orphaned), re-asserts FORCE RLS, and adds
the `program_scoped_role` / `program_dashboard_scope_json` /
`program_steering_escalate` / `program_acceptance_json` definer doors
with PUBLIC execute revoked, and registers the `programs` screen in
`nav_item_catalogue` (group steering) so a saved layout is never
refused for it.
It sorts before 999770 in lexicographic order, which is safe: the FK
target already exists and the doors check for the 999770 tables at call
time and refuse until part 1 merges. Mirror in `db/sql/` is
byte-identical. No DROP TRIGGER, no guard or baseline weakening.
