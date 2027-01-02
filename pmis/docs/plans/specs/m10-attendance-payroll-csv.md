# M10 Attendance: payroll file polish

Status: built (draft PR, stacked on M9, M8 and M4). Migration 2270, contract 0.15.2270, mirror `db/sql/202701021415_attendance_payroll.sql`. CSV only: the file is downloaded by an admin; nothing is sent to a payroll system.

## Rules (from the approved attendance decisions)
- Attendance is the timesheet source; payroll is a CSV export only. No new table, no new key, no table grant. admin.settings, or attendance.read for the regions of the grant (unchanged).
- Only closed punches that are not pending or rejected count as payable (unchanged from M4).

## Figures per person and month (`GET /admin/attendance/payroll?month=&site_code=`)
`days`, `payable_minutes`, `weekend_minutes` (non-working days that are not holidays), `holiday_minutes` (days of the holiday calendar; M4 counted every non-working day here), `late_minutes` and `late_days` (after the shift start plus its grace, by the shift of the punch, in the business time zone; adjusted times are used), `absence_days` (working days of the month inside a recorded absence; the fact only, never the kind), `sites`, and the M4 counts of off-site, pending, rejected, open and adjusted punches. `site_code` limits the figures to one site (an unknown code, or a site outside the regions of the grant, is refused). The month must be YYYY-MM, year 2000 to 2100.
`attendance_payroll(text)` keeps its signature and grants and now calls `attendance_payroll(text, text)`.

## The file (`GET /admin/attendance/payroll.csv`)
- Header row in English (the M4 names) or Arabic (`lang`). Hours are decimal with a dot and two decimals, or whole minutes (`unit=minutes`, and the header says minutes). Numbers never use a locale.
- Optional last row with the totals (`totals=1`, off by default because an import reads every row as a person). The sites column is not added up.
- File name `attendance-YYYY-MM.csv`, or `attendance-YYYY-MM-SITECODE.csv`; only letters, digits, dot, dash and underscore stay in the name.
- UTF-8 with a byte-order mark; text starting like a formula is neutralised (unchanged).

## UI
Settings > Screens > Attendance, card "Monthly payroll file": month, site code (optional), header language, unit, totals row, Download CSV. A bad month or site code hides the link and says why. EN and AR.

## Tests
`apps/api/test/attendance-csv.test.ts` (header, hours and minutes, Arabic header, totals row, empty month, file name; run locally with the web runner on a copy, the API suite itself runs in CI) and `apps/web/src/pages/attendancePayroll.test.tsx`. The SQL runs first in CI.
