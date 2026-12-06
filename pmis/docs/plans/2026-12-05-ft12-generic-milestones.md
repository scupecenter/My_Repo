# FT-12 — Generic project milestones (0.15.4255)

- Date: 2026-12-05. Base: main `2e65a94696`.
- Review: features best-practice review (`features-best-practice-review-2026-12-05.md`, FT-12, P1).
  Every live "milestone" was the computed site-workflow milestone system MS1–MS10; there was no
  way to mark a user-defined key date — "permit granted", "client acceptance walkthrough" — on a
  task or a register record, and no rollup of those dates outside the site workflow.

## What it does

- A milestone flag on a task instance and on a register record (`is_milestone`, migration 4255).
  The flag is light display state, like a checklist tick or a comment reaction: it does not bump
  the If-Match version, it changes no progress, gate or approval rule, and no workflow or register
  trigger reads it. Setting it is audited (`task_milestone_set` / `record_milestone_set`).
- The flag on a record is a property of the logical record: `record_set_milestone` sets it on every
  version of the entity, and migration 4255 carries it in `reg_new_version` (018), so a new version
  of a flagged record keeps the flag when it becomes current.
- `GET /milestones` (`listMilestones`): the rollup — flagged tasks (date = planned, else due) and
  flagged current records (no single key date, so `date` is null) of the caller's regions, soonest
  first, each with its site, state, link and `can_edit`. At most `limit` rows.
- `PATCH /tasks/{task_id}/milestone` and `PATCH /registers/{register_key}/records/{record_id}/milestone`
  (`{is_milestone}`): 403 `action_forbidden` without the edit right, 404 outside the read scope.
- This is NOT the computed site-workflow milestones MS1–MS10, NOT the workflow milestone task
  (`task_definitions.is_milestone_task`, whose date on v2+ is set automatically), and NOT the
  milestone weight of open PR #2100 (D53b), which this does not touch.
- Web: a Milestones page (`/milestones`, nav entry next to Workload, opens with the Site Register +
  Reports view) listing the rollup with an unmark button per editable row; a `MilestoneToggle` in the
  task drawer (next to the labels) and in the register record drawer (next to the labels), shown only
  when the caller may mark. `TaskSummary` carries `is_milestone`, `TaskDetail` and `RegisterRecord`
  carry `can_mark_milestone`.

## Files

- DB: `apps/api/prisma/migrations/4255_milestone_flag/migration.sql` + byte-identical mirror
  `db/sql/4255_milestone_flag.sql` (columns, partial indexes, the four doors, the `reg_new_version`
  carry, the grants block). Prisma: `apps/api/prisma/schema.prisma` (`is_milestone` on `TaskInstance`
  and `RegisterRecord`).
- API: `apps/api/src/milestones/milestones.service.ts` + `milestones.controller.ts` (new module,
  own lines in `app.module.ts`); `apps/api/src/tasks/task-view.service.ts` (`taskSelect`,
  `TaskRow` / `TaskSummaryDto`, summaries mapping), `task-detail.service.ts` (`can_mark_milestone`),
  `apps/api/src/registers/registers.service.ts` (`RecordRow`, `baseSelect`, `dtos()`),
  `apps/api/src/me/me.service.ts` (nav `milestones` key).
- Contract: `contracts/openapi.yaml` (changelog 0.15.4255, three paths, `MilestoneItem` /
  `MilestoneList` schemas, `TaskSummary.is_milestone`, `TaskDetail.can_mark_milestone`,
  `RegisterRecord.is_milestone` / `can_mark_milestone`); `apps/web/src/api/schema.d.ts`
  (regenerated shape, edited by hand — no `npm run gen:api` on this VM); `apps/web/src/api/types.ts`.
- Web: `apps/web/src/api/milestones.ts` (new: `useMilestones`, `useSetTaskMilestone`,
  `useSetRecordMilestone`), `apps/web/src/components/MilestoneToggle.tsx` (new),
  `apps/web/src/pages/Milestones.tsx` (new) + `Milestones.test.tsx` (new),
  `apps/web/src/components/TaskDrawer.tsx` + `RegisterDrawer.tsx` (toggle),
  `apps/web/src/App.tsx` (route), `apps/web/src/lib/navItems.ts` (nav entry, `weekly` Flag icon),
  `apps/web/src/i18n/en.json` + `ar.json` (`milestones.*`).

## Tests (CI)

- API `apps/api/test/milestones.test.ts`: 401 without a session on all three endpoints; 422 on a
  missing / wrong-typed / extra-key flag; task mark → 200, in the rollup with the due date, version
  unchanged, audit row written, unmark removes it; reader without the edit right is 403, a task
  outside the read scope is 404 and absent from the rollup; record mark → in the rollup with a null
  date, `is_milestone` / `can_mark_milestone` on the record, and the flag survives a new version
  (approved → `POST .../versions` → the new version is still flagged); record reader without the
  edit right is 403.
- Web `apps/web/src/pages/Milestones.test.tsx`: flagged tasks listed with their date, flagged
  records with no date, unmark offered only on editable rows, the empty state when nothing is
  flagged; the toggle calls back with the next value, shows its pressed state, and is hidden
  without the mark right.

## Not covered

- Milestone weight (D53b, open PR #2100) and the computed site-workflow milestones MS1–MS10 are
  untouched. No notification, reminder or SLA is attached to a milestone; the rollup is a list,
  not a calendar. No new permission key, role or grant: the flag reuses the existing sites /
  register-module edit rights.
