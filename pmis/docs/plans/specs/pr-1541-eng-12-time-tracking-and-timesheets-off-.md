# ENG-12: time tracking and timesheets (off by default)

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Spec note for PR #1541, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-12: time tracking and timesheets (off by default)
- Base branch: `main`
- Size: 39 files changed, 2007 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1452_time_tracking.sql, app_grants.sql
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

## Contract paths added
- /time/week
- /time/entries
- /time/week/submit
- /time/week/decide
- /time/timer/start
- /time/timer/stop
- /time/team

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
- en (41): timesheet, section_screens_time-tracking, title, subtitle, off, off_hint, prev, next, task, pick_task, start, stop, timer_running, timer_stopped, week_total, day_total, bad_hours, note_label, submit, submitted, locked, no_tasks, state_open, state_submitted, state_approved
- ar (41): timesheet, section_screens_time-tracking, title, subtitle, off, off_hint, prev, next, task, pick_task, start, stop, timer_running, timer_stopped, week_total, day_total, bad_hours, note_label, submit, submitted, locked, no_tasks, state_open, state_submitted, state_approved

## Tests added
- ENG-12 time tracking (`apps/api/test/time.test.ts`)
- is off by default: the week and an entry answer 404 (`apps/api/test/time.test.ts`)
- logs minutes, keeps them per task and day, refuses over the daily maximum, and locks a submitted week (`apps/api/test/time.test.ts`)
- the timer: start, one at a time, stop adds the elapsed minutes, and a stranger sees none of it (`apps/api/test/time.test.ts`)
- a stranger without the grant sees none of the rows, and cannot decide a week (`apps/api/test/time.test.ts`)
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

## Files
Code:
- `apps/api/prisma/migrations/1452_time_tracking/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/time/time.controller.ts`
- `apps/api/src/time/time.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/timeTracking.ts`
- `apps/web/src/components/Shell.tsx`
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
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Timesheet.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/TimeTrackingSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1452_time_tracking.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/time.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/Timesheet.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-timesheet.md`
- `docs/customer/time-tracking.md`
- `docs/ops/data-reset.md`

## Done (verified 2026-12-09)

- Migration and grants: PR #1541 merged 2026-12-05; migration 1452_time_tracking on main.
- API routes and the service, off by default: apps/api/src/time/time.controller.ts and time.service.ts.
- Contract paths /time/*: contracts/openapi.yaml.
- Web timesheet page, settings screen and the API client: apps/web/src/pages/Timesheet.tsx, apps/web/src/pages/settings/TimeTrackingSettings.tsx, apps/web/src/api/timeTracking.ts.
- Tests: apps/api/test/time.test.ts and apps/web/src/pages/Timesheet.test.tsx.
- Docs: docs/customer/time-tracking.md and the changelog fragment.
