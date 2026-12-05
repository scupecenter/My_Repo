# M8 Attendance: shifts and the holiday calendar (migration 2250)

Spec note for PR #1989, extracted from the diff against its base branch (`feat/m4-attendance`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M8 Attendance: shifts and the holiday calendar (migration 2250)
- Base branch: `feat/m4-attendance`
- Size: 17 files changed, 1777 insertions(+), 486 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2250_attendance_shifts_holidays.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /admin/attendance/holidays (`apps/api/src/attendance/attendance.controller.ts`)

## Contract paths added
- /admin/attendance/holidays

## Schema models added
- none

## Settings keys referenced
- atts.holiday
- atts.workday
- atts.weekend
- atts.not_punched
- atts.shifts
- atts.shifts_note
- atts.shift_code
- atts.shift_name_en
- atts.shift_name_ar
- atts.shift_start
- atts.shift_end
- atts.shift_grace
- common.remove
- atts.shift_overnight
- atts.shift_add
- atts.assign
- atts.holiday_clock_in
- atts.holiday_allow
- atts.holiday_flag
- common.save
- settings.audited
- atts.holidays
- atts.holidays_note
- atts.holidays_empty
- atts.tentative

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- M8 Attendance shifts and holidays (`apps/web/src/pages/attendanceShifts.test.tsx`)
- names a shift in EN and AR, assigns a person, and saves with a reason (`apps/web/src/pages/attendanceShifts.test.tsx`)
- will not save an assignment to a shift that does not exist, or two shifts with one code (`apps/web/src/pages/attendanceShifts.test.tsx`)
- lists the holidays of the calendar for a year and the daily report names a holiday (`apps/web/src/pages/attendanceShifts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2250_attendance_shifts_holidays/migration.sql`
- `apps/api/src/attendance/attendance.controller.ts`
- `apps/api/src/attendance/attendance.service.ts`
- `apps/web/src/api/attendance.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.attendance.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/AttendanceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2250_attendance_shifts_holidays.sql`
Tests:
- `apps/web/src/pages/attendanceShifts.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-attendance-shifts-holidays.md`
