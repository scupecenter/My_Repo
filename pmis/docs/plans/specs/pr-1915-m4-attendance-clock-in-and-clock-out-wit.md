# M4 Attendance: clock-in and clock-out with GPS (default off)

Spec note for PR #1915, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M4 Attendance: clock-in and clock-out with GPS (default off)
- Base branch: `main`
- Size: 36 files changed, 3744 insertions(+), 461 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 9416_attendance.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /me/attendance (`apps/api/src/attendance/attendance.controller.ts`)
- GET /me/attendance/sites (`apps/api/src/attendance/attendance.controller.ts`)
- POST /me/attendance/clock-in (`apps/api/src/attendance/attendance.controller.ts`)
- POST /me/attendance/clock-out (`apps/api/src/attendance/attendance.controller.ts`)
- GET /admin/attendance/config (`apps/api/src/attendance/attendance.controller.ts`)
- PUT /admin/attendance/config (`apps/api/src/attendance/attendance.controller.ts`)
- GET /admin/attendance/daily (`apps/api/src/attendance/attendance.controller.ts`)
- GET /admin/attendance/exceptions (`apps/api/src/attendance/attendance.controller.ts`)
- GET /admin/attendance/payroll (`apps/api/src/attendance/attendance.controller.ts`)
- GET /admin/attendance/payroll.csv (`apps/api/src/attendance/attendance.controller.ts`)
- POST /admin/attendance/entries/:id/decide (`apps/api/src/attendance/attendance.controller.ts`)
- POST /admin/attendance/entries/:id/adjust (`apps/api/src/attendance/attendance.controller.ts`)

## Contract paths added
- /me/attendance
- /me/attendance/sites
- /me/attendance/clock-in
- /me/attendance/clock-out
- /admin/attendance/config
- /admin/attendance/daily
- /admin/attendance/exceptions
- /admin/attendance/payroll
- /admin/attendance/payroll.csv
- /admin/attendance/entries/{id}/decide
- /admin/attendance/entries/{id}/adjust

## Schema models added
- none

## Settings keys referenced
- atts.title
- atts.note
- atts.enabled
- atts.radius
- atts.floor
- atts.beyond
- atts.refuse
- atts.mark
- atts.approval
- atts.shift_start
- atts.shift_end
- atts.overrides
- common.save
- settings.audited
- atts.daily
- atts.holiday
- atts.workday
- atts.weekend
- atts.daily_empty
- atts.person
- atts.site
- atts.in
- atts.out
- atts.late
- atts.approve
- atts.reject
- atts.adjust
- atts.adjust_note
- atts.exceptions
- atts.exceptions_note
- and 4 more

## Strings added (key names)
- en (6): outside_radius, accuracy_too_low, site_without_coordinates, outside_plan, section_screens_attendance, event_attendance_punched
- ar (6): outside_radius, accuracy_too_low, site_without_coordinates, outside_plan, section_screens_attendance, event_attendance_punched

## Tests added
- attendance payroll csv (`apps/api/test/attendance-csv.test.ts`)
- neutralises formulas and quotes commas, quotes and new lines (`apps/api/test/attendance-csv.test.ts`)
- writes a byte-order mark, a header, hours with two decimals and CRLF lines (`apps/api/test/attendance-csv.test.ts`)
- an empty month is the header only (`apps/api/test/attendance-csv.test.ts`)
- M4 Attendance (`apps/web/src/pages/attendance.test.tsx`)
- is off by default: the page says so and no card shows (`apps/web/src/pages/attendance.test.tsx`)
- the admin turns it on with a reason; the setting defaults are 50 m and refuse (`apps/web/src/pages/attendance.test.tsx`)
- clocks in inside the radius and out again (`apps/web/src/pages/attendance.test.tsx`)
- refuses beyond the radius, and records it as off-site when the setting says so (`apps/web/src/pages/attendance.test.tsx`)
- refuses a reading worse than the accuracy floor (`apps/web/src/pages/attendance.test.tsx`)
- shows no button and a short reason when today is outside the plan dates (`apps/web/src/pages/attendance.test.tsx`)
- says so when the device cannot give a position (nothing is sent) (`apps/web/src/pages/attendance.test.tsx`)
- an admin adjusts a closed punch with a reason; the row shows it (`apps/web/src/pages/attendance.test.tsx`)
- the exceptions queue lists an out-of-range punch with its reason (`apps/web/src/pages/attendance.test.tsx`)
- dashboard attendance card (`apps/web/src/pages/dashboardAttendance.test.tsx`)
- shows nothing until the daily report answers, then the four numbers (`apps/web/src/pages/dashboardAttendance.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/9416_attendance/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/attendance/attendance.controller.ts`
- `apps/api/src/attendance/attendance.csv.ts`
- `apps/api/src/attendance/attendance.service.ts`
- `apps/api/src/integrations/outbound.schema.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/attendance.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.attendance.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/Attendance.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/dashboardAttendance.tsx`
- `apps/web/src/pages/settings/AttendanceSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/9416_attendance.sql`
Tests:
- `apps/api/test/attendance-csv.test.ts`
- `apps/web/src/pages/attendance.test.tsx`
- `apps/web/src/pages/dashboardAttendance.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/test/setup.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-attendance.md`
- `docs/ops/data-reset.md`
