# M10 Attendance: payroll CSV polish (migration 2270)

Spec note for PR #1991, extracted from the diff against its base branch (`feat/m9-attendance-approvals`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M10 Attendance: payroll CSV polish (migration 2270)
- Base branch: `feat/m9-attendance-approvals`
- Size: 16 files changed, 411 insertions(+), 42 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021415_attendance_payroll.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- atts.month
- atts.payroll_site
- atts.csv_lang
- atts.csv_unit
- atts.unit_hours
- atts.unit_minutes
- atts.csv_totals
- atts.download
- atts.csv_bad

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- writes a byte-order mark, a header, hours with a dot and two decimals and CRLF lines (`apps/api/test/attendance-csv.test.ts`)
- can write whole minutes instead of hours, and the header says so (`apps/api/test/attendance-csv.test.ts`)
- has an Arabic header with the same number of columns (`apps/api/test/attendance-csv.test.ts`)
- adds a totals row only when asked, and does not add up sites (`apps/api/test/attendance-csv.test.ts`)
- an empty month is the header only, with no totals row (`apps/api/test/attendance-csv.test.ts`)
- names the file by month and site code, without unsafe characters (`apps/api/test/attendance-csv.test.ts`)
- M10 Attendance payroll file (`apps/web/src/pages/attendancePayroll.test.tsx`)
- builds the file address from the options, and leaves the defaults out (`apps/web/src/pages/attendancePayroll.test.tsx`)
- the download link follows the options; a bad site code or month hides it (`apps/web/src/pages/attendancePayroll.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021415_attendance_payroll/migration.sql`
- `apps/api/src/attendance/attendance.controller.ts`
- `apps/api/src/attendance/attendance.csv.ts`
- `apps/api/src/attendance/attendance.service.ts`
- `apps/web/src/api/attendance.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/AttendanceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021415_attendance_payroll.sql`
Tests:
- `apps/api/test/attendance-csv.test.ts`
- `apps/web/src/pages/attendancePayroll.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-attendance-payroll-csv.md`
