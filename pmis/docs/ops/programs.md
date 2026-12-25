# Programs (Master items 189-190, decision 605)

Programs are an **optional** grouping/oversight layer over projects. A project
works under its Portfolio with no program; nothing forces a program, and
`project_id`, the 43 registers and Site Hub are unchanged.

## What already existed

`pmo_programmes` (migration 9690) with `portfolio_id` FK to `pmo_portfolios`,
code, Arabic/English names and descriptions, manager, sponsor, planned dates
and status, plus `pmo_programme_projects` and `/pmo-features/programmes`.
PR1 (item 189, migration 999750) completes the missing core only; there is no
parallel `programs` table or engine. PR2 (item 190) adds the dashboard,
Portfolio rollup screens and escalation surface on `feat/programs-dashboard`.

## PR1 core

- Status `DRAFT | ACTIVE | ON_HOLD | COMPLETED | CLOSED`.
- `projects.program_id` nullable FK, backfilled from and synced with
  `pmo_programme_projects`. Detach is `program_id = NULL` only: no project,
  Site Hub row, custody row or register record is deleted.
- `target_benefits` linked to the existing pmo-benefits register
  (`benefits_realization`), validated in the database.
- Positions `PROGRAM_MANAGER`, `PROGRAM_DIRECTOR` (the sponsor) and
  `PROGRAM_COORDINATOR` in the existing roles engine, scoped per program
  through `user_role_assignment_programs`, FORCE RLS on `program_id`.
  Manager: assigned programs, attach/detach within permission, dashboard and
  reports, target benefits, steering escalation. Director: oversight and
  approval inside the `governance.authority_matrix` ceiling (12705); beyond
  it the steering committee (12340) decides. Coordinator: follow-up, reports
  and coordination in scope.
- Portfolio totals count each project **once** (`double_count = 0`); programs
  are never added on top of projects.
- Shared services (notifications, reports, export, rules, automation, search,
  audit, documents, integrations, Connect) scope by the one
  `program_scope_json` descriptor under the caller's own rights; AI/Ask
  `can_execute = false` with mandatory human approval.
- API: `GET/POST /programs`, `GET/PUT /programs/{id}`,
  `POST /programs/{id}/projects`, `POST /programs/{id}/projects/remove`,
  `GET /programs/{id}/scope`, `GET /programs/portfolio/{portfolioId}/rollup`,
  `POST /programs/assignment-scope`, `POST /programs/{id}/escalate`.
  Minimal admin screen at `/programs` (Arabic/English): create, attach, detach.

## Hard limit

Joining a program grants nothing else: no FORCE RLS bypass, no hold release
(#4452), no FAC close and no `contract_owner` change without their own formal
permissions. Escalation delegates to `steering_submit`, which re-checks
committee membership itself.

## Data reset

`program_target_benefits` and `user_role_assignment_programs` are project data
(DELETE, part `sites`); programs themselves stay configuration (KEEP, 9690).
