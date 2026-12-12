# M4 Attendance: clock-in and clock-out with GPS at the site

Status: built (draft PR), default OFF. Migration 9416, contract 0.15.9416, mirror `db/sql/9416_attendance.sql`.

## Rules (from the request)
- One button to clock in. Only a person with an open task at that site, and only on a day inside that task's plan (planned start to planned end, the fields `task_instances.planned_start` and `planned_date`). No plan, or today outside the dates: no button, a short reason in the card (`no_plan`, `outside_dates`).
- GPS coordinates are stored with each punch. Clock-in is allowed only within a radius of the site: default 50 m, a per-site override, both in Settings, from 5 m up. Beyond the radius the Settings choice decides: refuse, or record as "out of range" (optionally waiting for an admin decision).
- Clock-out stores its coordinates and an on-site flag. An accuracy floor (default 100 m) applies; a worse reading is refused at clock-in, and at clock-out it is recorded with the flag unset (a person is never trapped clocked in).
- Punch events only. No continuous tracking: the position is read once, when the button is pressed, and nothing runs in between.
- No edits. The raw punch columns are immutable (trigger). The one correction is an admin adjustment (reason, audited, both versions kept in `attendance_adjustments`).
- Reports: daily (shift lateness, holiday and weekend from the default work calendar), and a monthly payroll file (JSON and CSV).
- Reuses the media geotag distance: same haversine and earth radius as `media/geo.ts` `distanceM`, in SQL as `attendance_distance_m`.

## Tables
`attendance_entries` (not `time_entries`: that name belongs to the timesheet, migration 1452, PR #1168) and `attendance_adjustments`. Row-level security on, no grant to the app role; every door is a SECURITY DEFINER function. In the data reset the punches go with their site (sites part, ON DELETE CASCADE; the guard lets only the running reset delete), like task_checklist_items.

## Setting `attendance.config` (guarded, versioned, reason and audit on every change)
`enabled` (false), `radius_m` (50), `site_radius` {site: m}, `beyond_radius` refuse | mark_off_site, `off_site_approval` (false), `accuracy_floor_m` (100), `shifts` [{code, start, end, grace_min}].

## Doors
`GET /me/attendance`, `GET /me/attendance/sites`, `POST /me/attendance/clock-in`, `POST /me/attendance/clock-out`; admin.settings: `GET/PUT /admin/attendance/config` (the GET is readable by everyone), `GET /admin/attendance/daily`, `GET /admin/attendance/payroll(.csv)`, `POST /admin/attendance/entries/{id}/decide`, `.../adjust`.

## UI
One component, `AttendanceClockCard`, used on the Attendance page, the site page and the task drawer. It renders nothing while the module is off, and nothing on a site where the person has no open task. Mobile first: one full-width button. Settings: Settings > Screens > Attendance (settings, daily report with off-site decisions, payroll download).

## Decisions recorded (open design questions, picked as asked)
1. Task match: ball in court, or a pending voter at the current level (the same "mine" rule as My Work).
2. Table name `attendance_entries` because of the 1452 clash.
3. A clock-out is never refused (distance or accuracy); the flag is NULL when the reading is worse than the floor.
4. One shift is chosen per punch: the shift whose start is nearest to the clock-in time. Late minutes are counted after start plus grace.
5. Payable minutes: closed entries whose approval is none or approved. Pending and rejected are counted but not paid.
6. Days are cut in the business time zone (`calc.timezone`).
7. Wording: "Out of range", never "you are not at the site".
8. A person with no clock-out stays open; an admin adjusts after the clock-out.

## For Ahmed's decision (nothing shipped for these; the permission key was decided and is shipped)
- DECIDED (owner, 2026-12-02): one new key, `attendance.read` (module attendance, action view), for the daily report and payroll figures, scoped to the regions of the grant. No `attendance.manage`: settings, off-site decisions and adjustments stay `admin.settings`. No role.
- No table-access widening. Nothing is granted to the app role.
- Open: a nav entry (Connect > Attendance) needs the nav catalogue row and the Connect page, which are not on main yet. The card works on the site and task pages without it.
- Open: timesheet (#1168), workload and plan link points, pending the integration review.

## Not built
Per-person shift assignment, an "absent" list (the daily report lists who punched), the adjustment screen (the API door exists), push notices of pending off-site punches.

## Exceptions queue

`GET /admin/attendance/exceptions?from&to` (admin.settings, or attendance.read within the grant's regions) lists punches that need a look: pending_decision, out_of_range, missing_clock_out, late, on_absence. The absence reason is the fact only, never the kind. Read only. It is shown as a card on the attendance settings screen.

## Webhook event

`attendance_punched` is a new kind in the existing outbound engine (no new queue, signing or log). It fires on a clock-in and on a clock-out. It is off unless the outbound switch is on and a destination lists the event. The payload has ids (entry, site, task), the side (in or out), the time and the link `/attendance`. No name, no coordinates.

## Dashboard card

Card code `attendance` (catalogue patched in place in migration 9416, as the hub tiles card was). It shows punches today, on-site share, still clocked in and waiting for a decision, from the daily report the caller may already read. Hidden until an admin adds it to a tab.

## Server acceptance of the mobile punch body

- Clock-in and clock-out accept `reason`, `captured_at` and `client_action_id` in addition to the position. An off-site clock-in needs a reason when `off_site_reason_required` is on (default) and waits for an admin decision when `off_site_approval` is on; `GET /admin/attendance/approvals` lists the pending queue and the decide door approves or rejects with a note.
- `captured_at` is the device time of the reading and becomes the effective punch time, so an offline-queued punch keeps its real time; it is bounded by `offline_queue_enabled`, `offline_max_age_hours` (default 72) and `captured_at_future_tolerance_min` (default 5). The plan-window and shift checks use the captured day.
- `client_action_id` is the idempotency key: a replay by the same person returns the first punch instead of creating a second one (unique per person for clock-in and for clock-out).
- Complete settings, all in Settings > Screens > Attendance, activated by an admin with no coding: enabled, clock-in/clock-out switches, radius and per-site radius, beyond-radius choice, off-site approval, off-site reason required, accuracy floor, offline queue and its oldest accepted age, device-clock tolerance, notifications (central notifications unit: `approval_due` to approvers, `system` to the person on the decision), audit (always on), shifts.
- Every punch and decision is audited; raw punch columns including reason, captured time and client action id are immutable.
