# WH-16: ENG-12 follow-ups (timesheet load, drawer, dashboard card, export, notices, suggestions, copy last week)

Spec note for PR #1595, extracted from the diff against its base branch (`eng12`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-16: ENG-12 follow-ups (timesheet load, drawer, dashboard card, export, notices, suggestions, copy last week)
- Base branch: `eng12`
- Size: 48 files changed, 3107 insertions(+), 31 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1452_time_tracking.sql, 1520_time_followups.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /week (`apps/api/src/time/time.controller.ts`)
- PUT /entries (`apps/api/src/time/time.controller.ts`)
- POST /timer/start (`apps/api/src/time/time.controller.ts`)
- POST /timer/stop (`apps/api/src/time/time.controller.ts`)
- POST /week/submit (`apps/api/src/time/time.controller.ts`)
- POST /week/decide (`apps/api/src/time/time.controller.ts`)
- GET /team (`apps/api/src/time/time.controller.ts`)
- GET /load (`apps/api/src/time/time.controller.ts`)
- GET /task/:id (`apps/api/src/time/time.controller.ts`)
- GET /card (`apps/api/src/time/time.controller.ts`)
- GET /week/suggestions (`apps/api/src/time/time.controller.ts`)
- GET /week/export (`apps/api/src/time/time.controller.ts`)

## Contract paths added
- /time/week
- /time/entries
- /time/week/submit
- /time/week/decide
- /time/timer/start
- /time/timer/stop
- /time/team
- /time/load
- /time/task/{task_id}
- /time/card
- /time/week/suggestions
- /time/week/export

## Schema models added
- none

## Settings keys referenced
- common.loading
- rules.range
- tts.title
- tts.note
- tts.enabled
- tts.week_start
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (69): timesheet, open_tasks, logged, logged_hint, section_screens_time-tracking, no_reassign_hint, title, hint, total, open, open_hint, subtitle, off, off_hint, prev, next, task, pick_task, start, stop, timer_running, timer_stopped, week_total, day_total, bad_hours
- ar (69): timesheet, open_tasks, logged, logged_hint, section_screens_time-tracking, no_reassign_hint, title, hint, total, open, open_hint, subtitle, off, off_hint, prev, next, task, pick_task, start, stop, timer_running, timer_stopped, week_total, day_total, bad_hours

## Tests added
- ENG-12 time tracking (`apps/api/test/time.test.ts`)
- is off by default: the week and an entry answer 404 (`apps/api/test/time.test.ts`)
- logs minutes, keeps them per task and day, refuses over the daily maximum, and locks a submitted week (`apps/api/test/time.test.ts`)
- the timer: start, one at a time, stop adds the elapsed minutes, and a stranger sees none of it (`apps/api/test/time.test.ts`)
- a stranger without the grant sees none of the rows, and cannot decide a week (`apps/api/test/time.test.ts`)
- ENG-12 follow-ups (`apps/api/test/time.test.ts`)
- load, task totals, the card and the export read the caller\ (`apps/api/test/time.test.ts`)
- the new reads answer 404 and the card answers disabled while the setting is off (`apps/api/test/time.test.ts`)
- time_week_notify reminds the person once and alerts the approvals.approve holder once (`apps/api/test/time.test.ts`)
- week helpers (`apps/web/src/pages/Timesheet.test.tsx`)
- finds the first day of the week for each week start, without time zone drift (`apps/web/src/pages/Timesheet.test.tsx`)
- Timesheet (ENG-12) (`apps/web/src/pages/Timesheet.test.tsx`)
- is off by default and says where to switch it on (`apps/web/src/pages/Timesheet.test.tsx`)
- logs hours, totals the day and the week, submits, and then locks the week (`apps/web/src/pages/Timesheet.test.tsx`)
- refuses more than the daily maximum (`apps/web/src/pages/Timesheet.test.tsx`)
- Time tracking settings (ENG-12) (`apps/web/src/pages/Timesheet.test.tsx`)
- shows the switch off by default and saves it with a reason (`apps/web/src/pages/Timesheet.test.tsx`)
- Team weeks (ENG-12) (`apps/web/src/pages/Timesheet.test.tsx`)
- lists submitted weeks, returning needs a reason, approving locks the row (`apps/web/src/pages/Timesheet.test.tsx`)
- ENG-12 follow-ups (0.15.1520) (`apps/web/src/pages/Timesheet.test.tsx`)
- offers suggested rows and adds one to the grid without saving anything (`apps/web/src/pages/Timesheet.test.tsx`)
- copies the rows of last week through the normal save and reports the count (`apps/web/src/pages/Timesheet.test.tsx`)
- has an export button and marks holidays and leave days with a zero-hours note (`apps/web/src/pages/Timesheet.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1452_time_tracking/migration.sql`
- `apps/api/prisma/migrations/1520_time_followups/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/time/time.controller.ts`
- `apps/api/src/time/time.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/timeTracking.ts`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/screenSettings.ts`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.timeTracking.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/Absence.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Timesheet.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/dashboardTime.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/TimeTrackingSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1452_time_tracking.sql`
- `db/sql/1520_time_followups.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/time.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/Timesheet.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-timesheet-followups.md`
- `docs/changelog-fragments/2026-12-01-timesheet.md`
- `docs/customer/time-tracking.md`
- `docs/ops/data-reset.md`
