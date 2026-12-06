# ENG-4: daily-plan copy previous, recurring schedules timer, timer notices

Spec note for PR #1553, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-4: daily-plan copy previous, recurring schedules timer, timer notices
- Base branch: `main`
- Size: 44 files changed, 3095 insertions(+), 64 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1455_pm_auto_generate.sql, 1472_pm_auto_notify.sql, 1473_dp_copy_previous.sql, 1474_pm_after_close.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/daily-plan/daily-plan-copy.controller.ts`)
- PUT / (`apps/api/src/daily-plan/daily-plan-copy.controller.ts`)
- POST /:date/regions/:regionId/copy-previous (`apps/api/src/daily-plan/daily-plan.controller.ts`)
- GET /settings/pm-schedules/auto (`apps/api/src/registers/pm-schedules.controller.ts`)
- PUT /settings/pm-schedules/auto (`apps/api/src/registers/pm-schedules.controller.ts`)
- PUT /settings/pm-schedules/auto-notify (`apps/api/src/registers/pm-schedules.controller.ts`)

## Contract paths added
- /daily-plans/{date}/regions/{region_id}/copy-previous
- /settings/daily-plan/copy-previous
- /settings/pm-schedules/auto
- /settings/pm-schedules/auto-notify

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- settings.audited
- pm.auto_hint
- pm.auto_title
- pm.auto_note
- pm.notify_hint
- pm.notify_title
- pm.notify_note
- pm.site_merged_hint
- pm.site_merged
- pm.owner_hint
- pm.owner
- pm.skipped
- pm.after_hint
- pm.after
- pm.after_waiting

## Strings added (key names)
- en (22): t_scheduled_draft_skipped, t_scheduled_draft_created, auto_title, auto_note, auto_hint, owner, site_merged, site_merged_hint, notify_title, notify_note, notify_hint, after, after_hint, after_waiting, owner_hint, skipped, copy_prev, copy_prev_hint, copy_prev_done, title, note, hint
- ar (22): t_scheduled_draft_skipped, t_scheduled_draft_created, auto_title, auto_note, auto_hint, owner, site_merged, site_merged_hint, notify_title, notify_note, notify_hint, after, after_hint, after_waiting, owner_hint, skipped, copy_prev, copy_prev_hint, copy_prev_done, title, note, hint

## Tests added
- copy previous day, the option (`apps/api/test/daily-plan-copy-setting.test.ts`)
- is off by default and any signed-in person reads it (`apps/api/test/daily-plan-copy-setting.test.ts`)
- the copy is refused while the option is off (`apps/api/test/daily-plan-copy-setting.test.ts`)
- is changed only by an admin with a reason and a version, and records before and after (`apps/api/test/daily-plan-copy-setting.test.ts`)
- the copy runs once the option is on, writes one audit row and never locks the day (`apps/api/test/daily-plan-copy-setting.test.ts`)
- pm schedule template placeholders (ENG-4 follow-up) (`apps/api/test/pm-schedules.test.ts`)
- fills {site} {date} {owner} in text values only and leaves everything else as it is (`apps/api/test/pm-schedules.test.ts`)
- pm schedule due after the previous draft is closed (ENG-4 follow-up, migration 1474) (`apps/api/test/pm-schedules.test.ts`)
- validates after_close_days, waits while the last draft is open, and generate answers 409 meanwhile (`apps/api/test/pm-schedules.test.ts`)
- copy previous day option (`apps/web/src/pages/settings/dailyPlanCopy.test.tsx`)
- is off by default, saves with a reason and moves the version (`apps/web/src/pages/settings/dailyPlanCopy.test.tsx`)
- the server refuses a missing reason and a stale version (`apps/web/src/pages/settings/dailyPlanCopy.test.tsx`)
- the Daily Plan shows the Copy previous day button only while the option is on, and the copy adds a row (`apps/web/src/pages/settings/dailyPlanCopy.test.tsx`)
- recurring schedules timer option (`apps/web/src/pages/settings/pmAuto.test.tsx`)
- is off by default, saves with a reason and moves the version (`apps/web/src/pages/settings/pmAuto.test.tsx`)
- the server refuses a missing reason and a stale version (`apps/web/src/pages/settings/pmAuto.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1455_pm_auto_generate/migration.sql`
- `apps/api/prisma/migrations/1472_pm_auto_notify/migration.sql`
- `apps/api/prisma/migrations/1473_dp_copy_previous/migration.sql`
- `apps/api/prisma/migrations/1474_pm_after_close/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/daily-plan/daily-plan-copy.controller.ts`
- `apps/api/src/daily-plan/daily-plan-copy.schema.ts`
- `apps/api/src/daily-plan/daily-plan-copy.service.ts`
- `apps/api/src/daily-plan/daily-plan.controller.ts`
- `apps/api/src/daily-plan/daily-plan.service.ts`
- `apps/api/src/registers/pm-schedules.controller.ts`
- `apps/api/src/registers/pm-schedules.schema.ts`
- `apps/api/src/registers/pm-schedules.service.ts`
- `apps/web/src/api/dailyPlan.ts`
- `apps/web/src/api/dailyPlanCopy.ts`
- `apps/web/src/api/pmSchedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/mocks/handlers.dailyPlan.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/settings/DailyPlanCopyOption.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/PmAutoOption.tsx`
- `apps/web/src/pages/settings/PmSchedulesSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1455_pm_auto_generate.sql`
- `db/sql/1472_pm_auto_notify.sql`
- `db/sql/1473_dp_copy_previous.sql`
- `db/sql/1474_pm_after_close.sql`
Tests:
- `apps/api/test/daily-plan-copy-setting.test.ts`
- `apps/api/test/pm-schedules.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/dailyPlanCopy.test.tsx`
- `apps/web/src/pages/settings/pmAuto.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-daily-plan-copy-previous.md`
- `docs/changelog-fragments/2026-12-01-pm-auto-generate.md`
- `docs/reference/relations-map.md`
- `docs/spec/daily-plan-copy-previous.md`
- `docs/spec/pm-auto-generate.md`
- `docs/spec/pm-auto-notices.md`
