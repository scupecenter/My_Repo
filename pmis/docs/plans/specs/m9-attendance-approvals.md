# M9 Attendance: off-site approval workflow

Status: built (draft PR, stacked on M8 and M4). Migration 2260, contract 0.15.2260, mirror `db/sql/2260_attendance_approvals.sql`. Default OFF with the module; the workflow only has work when `off_site_approval` is on.

## What exists since M4
A punch recorded out of range is `pending` when `off_site_approval` is on. `attendance_decide` (admin.settings, a reason, audited) moves it to approved or rejected. Punches stay immutable. Payroll counts only closed punches that are not pending or rejected.

## What M9 adds
- Queue: `GET /admin/attendance/approvals?status=pending|decided|all&from&to` (admin.settings, or attendance.read for the regions of the grant). Pending lists every waiting punch with its age in hours and an `overdue` flag; decided and all need a date range of at most 62 days. Counts `pending` and `overdue`. At most 500 rows.
- Overdue: setting `approval_sla_hours` (default 48, 1 to 720). It only shows a chip and a count. Nothing is auto-approved and nothing is auto-rejected.
- Decide many: `POST /admin/attendance/entries/decide-many` {ids (1 to 50, distinct), approve, note}. admin.settings. All or nothing: one punch that is missing or not waiting stops the call (404 or 412) and nothing changes. One audit row per punch (the same `attendance_off_site_decided`).
- Notices (setting `approval_notify`, default true): a punch recorded as pending sends an in-app notice of the existing kind `approval_due` to every active System Admin (not to the person themself); a decision sends the owner of the punch a notice of the existing kind `system`. Through the one `notify` pipeline, so the person's notification preferences apply. A failed notice never blocks a punch or a decision (the trigger swallows errors).
- UI: Settings > Screens > Attendance, card "Off-site approvals": Waiting and Decided (last 30 days) tabs, waiting count, overdue count, tick boxes, select all, approve or reject the ticked with one reason. EN and AR.

## Not in M9
Delegates of admin.settings are not notified (only System Admins can be listed without a new rule); they see the queue and the count on the screen. Push to a phone is the existing notification channel settings, not a new one.

## No new table, no new key
Existing kinds only (`approval_due`, `system`). The migration grants EXECUTE on `notify` and `app_user_is_system_admin` to the module's own definer role `pmis_definer` so the trigger can call them. No table grant, no permission or role change.

## Tests
`apps/web/src/pages/attendanceApprovals.test.tsx` (empty queue, bulk decision moves punches to Decided, a reason is required). The SQL runs first in CI.
