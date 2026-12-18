# Plan row to Work link (PW-1): work type, task checklist, carry-over

Spec note for PR #1597, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Plan row to Work link (PW-1): work type, task checklist, carry-over
- Base branch: `main`
- Size: 26 files changed, 1372 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1533_plan_row_tasks.sql, 1534_plan_work_doors.sql, 1535_plan_work_carry.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /rows/:rowId/tasks (`apps/api/src/daily-plan/daily-plan.controller.ts`)
- PUT /rows/:rowId/work-type (`apps/api/src/daily-plan/daily-plan.controller.ts`)
- PUT /rows/:rowId/tasks/:taskId (`apps/api/src/daily-plan/daily-plan.controller.ts`)

## Contract paths added
- /daily-plans/plan-rows/{row_id}/tasks
- /daily-plans/plan-rows/{row_id}/work-type
- /daily-plans/plan-rows/{row_id}/tasks/{task_id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (18): work_save_first, work_type, work_tasks, work_none, work_no_tasks, work_ready, work_not_ready, work_done, work_carried, work_blocked_procurement, work_blocked_access, work_choose, work, work_types, work_types_hint, select_all, carry_over, ready_check
- ar (18): work_save_first, work_type, work_tasks, work_none, work_no_tasks, work_ready, work_not_ready, work_done, work_carried, work_blocked_procurement, work_blocked_access, work_choose, work, work_types, work_types_hint, select_all, carry_over, ready_check

## Tests added
- PW-1 plan row to work link (`apps/api/test/plan-work-link-wiring.test.ts`)
- every SQL door the service calls is defined by a migration (`apps/api/test/plan-work-link-wiring.test.ts`)
- every route of the controller is in the contract (`apps/api/test/plan-work-link-wiring.test.ts`)
- the classes are registered in the app module (`apps/api/test/plan-work-link-wiring.test.ts`)
- Plan row work link (1534) (`apps/web/src/pages/dailyPlanTasks.test.tsx`)
- lists the tasks with ready dots, done and carried marks, and the site blocker (`apps/web/src/pages/dailyPlanTasks.test.tsx`)
- ticks a task and changes the work type through the doors (`apps/web/src/pages/dailyPlanTasks.test.tsx`)
- asks to save a row that is not stored yet (`apps/web/src/pages/dailyPlanTasks.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1533_plan_row_tasks/migration.sql`
- `apps/api/prisma/migrations/1534_plan_work_doors/migration.sql`
- `apps/api/prisma/migrations/1535_plan_work_carry/migration.sql`
- `apps/api/src/daily-plan/daily-plan.controller.ts`
- `apps/api/src/daily-plan/daily-plan.service.ts`
- `apps/web/src/api/dailyPlan.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/DailyPlanTasks.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1533_plan_row_tasks.sql`
- `db/sql/1534_plan_work_doors.sql`
- `db/sql/1535_plan_work_carry.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/plan-work-link-wiring.test.ts`
- `apps/web/src/pages/dailyPlanTasks.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `tests/db-security/cases/F6_plan_row_tasks.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-pw1-plan-work-link.md`
