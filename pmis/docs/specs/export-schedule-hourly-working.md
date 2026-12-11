# "Every working hour" schedule cadence (C1-7)

Migration 10284. No new table.

## Working hours

Settings key `org.working_hours`, seeded Sunday to Thursday (`days` 0–4), 08:00 to 16:00, time zone
Africa/Tripoli, no holidays. Changed only through `admin_set_org_working_hours` (System Admin, reason, step-up,
If-Match, audited). The setter validates: one to seven weekdays 0–6; start and end as HH:MM with start before end;
a known time zone; holidays as YYYY-MM-DD dates. A holiday is skipped even when it falls on a working day.

`org_working_hours_json()` reads the key for any signed-in user and reports `can_edit` for a System Admin.

## The cadence

A schedule may now use cadence `hourly_working` in addition to daily, weekly and monthly. `export_schedule_save`
(0251, as patched by 0659) is patched in place to accept it; no extra key is needed on the schedule.

`export_schedule_next` (0251) is patched in place: when the cadence is `hourly_working` it delegates to
`export_schedule_next_working_hour`; daily, weekly and monthly are untouched. The helper takes the next hour
boundary strictly after the last run and advances hour by hour until the local time is inside the working hours
(days, start to end, not a holiday), at most one year ahead.

`export_schedules_json` and `export_schedules_due_unattended` (0659) both call `export_schedule_next`, so both
are covered without a change of their own: an hourly_working schedule starts when its owner opens Exports, or
unattended every hour while the system switch is ON, exactly like the other cadences.

`export_schedule_next_runs(p_item, p_after, p_n)` returns the next N runs of one schedule draft (default 5, at
most 10), each strictly after the previous one.

## API

- `GET/PUT /exports/working-hours` — the working hours (PUT: System Admin, reason, If-Match).
- `POST /exports/schedules/preview` — `{item, after?, n?}` returns `{runs}`; the next 5 runs by default.
- `PUT /exports/schedules` accepts `hourly_working` in the cadence enum.

## Web

- The Report Builder cadence list gains "Every working hour" and a "Next runs" button that shows the next 5 runs
  of the draft.
- New page `/exports/working-hours` — working days (checkboxes), start/end times, time zone, holidays (one date
  per line), reason, save.
