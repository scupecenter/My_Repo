# M8 Attendance: shifts and the holiday calendar

Status: built (draft PR, stacked on M4). Migration 2250, contract 0.15.2250, mirror `db/sql/2250_attendance_shifts_holidays.sql`. Default behaviour is unchanged while the module is OFF.

## What it adds
- Shifts get a name in English and Arabic (`name_en`, `name_ar`, at most 60 characters each). A shift that ends before it starts is an overnight shift.
- A shift can be assigned to a person: setting `attendance.config` key `shift_assign` {person id: shift code}. A punch takes the assigned shift; a person with no assignment keeps the M4 rule (the shift whose start is nearest to the clock-in time). Removing a shift from the list drops its assignments. Saving an assignment to an unknown person or an unknown shift is refused.
- The holiday calendar is the default work calendar that already exists (tables `work_calendars` and `holidays`, managed in Settings > Calendar, EN and AR names, kind, tentative flag). Attendance reads it. It does not copy, seed or change it, so SLA and workday calculations are untouched.
- Daily report (`GET /admin/attendance/daily`): adds `holiday_ar`, `holiday_kind`, `weekend` (a non-working day that is not a holiday), a per-row `on_holiday`, and `not_punched`: people with an assigned shift and no punch on a working day (no holiday, no weekend, no recorded absence). The absence is the fact only. `not_punched` is null for a reader limited to regions or to one site, because a person has no region of their own.
- Setting `holiday_clock_in` allow | flag (default allow). With flag, a punch on a holiday appears in the exceptions queue with the reason `on_holiday`. Nothing is ever refused because of a holiday: people do work on holidays.
- New `GET /admin/attendance/holidays?year=` (admin.settings, or attendance.read): the holidays of one year, names in EN and AR.

## No new table, no new key, no new grant
Only functions are replaced: `attendance_cfg`, `attendance_config_set`, `attendance_clock_in`, `attendance_daily`, `attendance_exceptions` (same names and signatures as M4, so their grants stay), plus two new functions `attendance_pick_shift` and `attendance_holidays` (SECURITY DEFINER, owned by `pmis_definer`, executable by the app role for the read door only). Read-only access of the definer role to `holidays`, `users` and `absences` is already in M4 (`users` and `absences` are read by the same functions).

## UI
Settings > Screens > Attendance gets two cards: Shifts (name EN and AR, start, end, grace, add up to six, remove, assignment lines, holiday mode, saved with a reason and an audit row) and Holidays (year picker, read only, EN or AR by language). The daily report shows the holiday name in the language of the screen with its kind, and the people not punched yet. Mobile first: the cards wrap.

## Tests
`apps/web/src/pages/attendanceShifts.test.tsx` (names saved, assignment and duplicate-code validation, overnight hint, holidays list, daily holiday label). EN and AR keys under `atts.*`. The SQL ran only in CI (rule: no SQL on production-like data).
