# Programs part 1 — core and security (migration 999770)

Display name: **Programs / البرامج**. Internal model, unchanged:
`Portfolio/PMO <- pmo_programmes (optional) <- pmo_programme_projects <- Projects`.

- No `programs` table, no parallel model, no `projects.program_id`:
  `pmo_programme_projects` (UNIQUE `project_id`) is the one link. A project
  with no link row is standalone directly under its Portfolio. Unlinking
  deletes the link row only — project, Site Hub, custody and registers are
  untouched.
- Settings `programmes.enabled` / `programmes.rollup_enabled` stay OFF by
  default (9690). Steering scope `program` is part 2 (#4484, 999760) and is
  not duplicated here; part 2 must read this core (`pmo_programmes`,
  `pmo_programme_assignments`) instead of assuming a `programs` table.

## Scoped roles (existing roles engine)

`PROGRAM_MANAGER`, `PROGRAM_DIRECTOR`, `PROGRAM_SPONSOR`,
`PROGRAM_COORDINATOR` are seeded positions (least privilege, no
all-regions/all-modules). A scoped role counts only when **both** an active
engine assignment of that code and a `pmo_programme_assignments` row for the
program exist; the assignment door refuses a person without the position.
Coordinator is follow-up/reporting read-only. Every program door checks the
scope in SQL (SECURITY DEFINER, FORCE RLS on `pmo_programmes`,
`pmo_programme_projects`, `pmo_programme_assignments`,
`pmo_programme_benefits`; the app role holds no direct grant):

- Manager of program A cannot see, join projects into, or edit program B
  (invisible = 404 `not_found`, including a project already in B).
- Creation stays `admin.settings`. A manager/director edits only their own
  program and cannot change portfolio, code, manager, sponsor, benefits
  owner or budget; a manager cannot close it; assignments need
  director/sponsor or admin.
- Nothing grants a bypass of RLS, custody (#4452), FAC closure or
  `contract_owner`: no door here writes custody, acceptance or contract
  ownership.

## Benefits and rollup (zero double count)

`pmo_programme_benefits` links the existing `benefits_realization` register
(UNIQUE `benefit_id`: one benefit counts in at most one program; a benefit
whose `portfolio_code` names another portfolio is refused). Program rollup
counts distinct projects/sites/benefits, progress on the
sites-completed/distinct-sites basis, program budget on its own basis never
added to portfolio money. `GET /pmo-features/programmes/portfolio/{id}/rollup`
splits projects, sites and benefits into in-programmes vs direct (disjoint
by construction) with `reconciled` flags and `double_count` 0 fields;
portfolio-wide figures need System Admin or portfolio membership.

## One platform scope

`pmo_programme_scope_json()` / `pmo_programme_visible_project_ids()` /
`pmo_programme_scope_allows_project()` give notifications, Report Center,
export, rules, automation, search, audit, documents, integrations, Connect
and AI/Ask the same distinct project-id scope on the existing central
engines — no parallel copies. AI/Ask stays `can_execute=false`, mandatory
HITL, external parties blocked.

## API (contract 0.15.999770)

Existing `/pmo-features/programmes*` doors become scope-aware. New:
`GET|POST /pmo-features/programmes/{id}/assignments`,
`POST .../assignments/remove`, `GET|POST .../benefits`,
`POST .../benefits/remove`, `GET .../options`, `GET .../platform-scope`,
`GET /pmo-features/programmes/portfolio/{portfolioId}/rollup`.
Mirror `db/sql/999770_programs_core_security.sql` is byte-identical.
No DROP TRIGGER, no guard or baseline weakening.

## Programs screen (items 3 and 189)

`Programs.tsx` picks everything by name/code from selection lists; no raw
id is typed by hand and ids travel only as option values. Creation selects
the portfolio from `GET /pmo/portfolios`. Per program,
`GET /pmo-features/programmes/{id}/options`
(`pmo_programme_options_json`, writers only: admin or the program
manager/director/sponsor; read-only callers get 403 and an invisible
program 404) lists the portfolio projects that may join (direct or already
in this program — a project in another program is absent, no leak), the
people holding a program position in the roles engine with their
already-assigned state, and the portfolio's unlinked benefits (a benefit
linked anywhere is absent). The screen edits assignments
(add/remove person+position) and benefits (link/unlink) beside project
attach/detach, and every edit carries a reason (minimum 3 characters)
that the schema and SQL doors require and audit; there is no default or
fallback reason. A read-only caller sees the current assignments and
benefits with no edit controls.
