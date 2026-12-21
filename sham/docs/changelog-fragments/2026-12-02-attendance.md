## 2026-12-02 (added): Attendance check-in/out by geolocation, disabled by default (migration 9416)
**Added**
- A one-button check-in/out card on the site page, the task drawer and the attendance page, for whoever has an open task at the site and today falls within its plan dates.
- The default radius is 50 m, customisable per site from Settings > Screens > Attendance; outside the radius either rejection or recording as "outside radius" with an optional decision.
- Coordinates are recorded only at the press, with no continuous tracking, and records cannot be edited except by an audited settlement with a reason.
- A daily report with official holidays, and a monthly payroll CSV file.
**Decisions**
- The table is named `attendance_entries` because `time_entries` is reserved for the timesheet (1452). One new permission key, `attendance.read`, for reading the daily report and the payroll file within the grant regions; settings, decisions and settlements stay `admin.settings`.
- The server accepts the off-site recording reason, the device reading time and the client action identifier (resending does not create a second record), with an approval queue and full settings from the screen without programming: radius, accuracy, approval, reason, offline queue, notifications through the central notifications unit and permanent audit.
