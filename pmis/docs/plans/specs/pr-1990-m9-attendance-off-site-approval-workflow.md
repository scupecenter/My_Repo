# M9 Attendance: off-site approval workflow (migration 9418)

Spec note for PR #1990, extracted from the diff against its base branch (`feat/m8-attendance-shifts`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M9 Attendance: off-site approval workflow (migration 9418)
- Base branch: `feat/m8-attendance-shifts`
- Size: 18 files changed, 821 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 9418_attendance_approvals.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /admin/attendance/approvals (`apps/api/src/attendance/attendance.controller.ts`)
- POST /admin/attendance/entries/decide-many (`apps/api/src/attendance/attendance.controller.ts`)

## Contract paths added or changed
- /admin/attendance/approvals (status/from/to, queue counts)
- /admin/attendance/entries/decide-many (added)

## Schema models added
- none

## Settings keys referenced
- atts.approvals
- atts.pending_count
- atts.overdue_count
- atts.approvals_note
- atts.tab_pending
- atts.tab_decided
- atts.approvals_empty
- atts.select
- atts.distance
- atts.age
- atts.overdue
- atts.select_all
- atts.approve_n
- atts.reject_n
- atts.decided_n

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- M9 Attendance off-site approvals (`apps/web/src/pages/attendanceApprovals.test.tsx`)
- shows an empty queue with a zero count (`apps/web/src/pages/attendanceApprovals.test.tsx`)
- decides the ticked punches with one reason; they move to the decided tab (`apps/web/src/pages/attendanceApprovals.test.tsx`)
- does not let more than one decision stand without a reason (`apps/web/src/pages/attendanceApprovals.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/9418_attendance_approvals/migration.sql`
- `apps/api/src/attendance/attendance.controller.ts`
- `apps/api/src/attendance/attendance.service.ts`
- `apps/web/src/api/attendance.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.attendance.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/AttendanceApprovals.tsx`
- `apps/web/src/pages/settings/AttendanceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/9418_attendance_approvals.sql`
Tests:
- `apps/web/src/pages/attendanceApprovals.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-attendance-approvals.md`
