# Attendance field link (ISDP-07, migration 9957)

Links a GPS clock-in to its task, site, corrective work order, EHS photo and team count,
with a distance report. Carrier: #3386 (corrective work orders register, migration 8102).

Already merged and reused, not rebuilt: GPS clock-in/out with site, task and distance
(9416, #1915), shifts and holidays (9417, #1989), off-site approvals (9418, #1990),
the central notifications unit, and the attachment engine (9934).

## Settings

`attendance.config.field_link`, default **off** (`enabled: false`). Once an admin enables it
(Settings door `PUT /admin/attendance/field-link/config`, admin.settings, reason, If-Match,
audited), a link requires task, site, work order, EHS photo and team count unless the admin
relaxes a requirement. `max_team_count` (100), `link_window_days` (7), `offline_enabled`,
`notify_on_link`, `notify_out_of_range`, `auto_flag_out_of_range` (an out-of-range link waits
for the existing off-site decision), `distance_report_enabled` and `ai_draft_enabled`
(default off) complete the set.

## Doors

- `POST /me/attendance/clock-in-field` — atomic GPS clock-in plus link (phone/offline queue,
  idempotent by `client_action_id` + `link_client_action_id`).
- `POST /me/attendance/entries/{id}/field-link` — link an existing own punch.
- `GET/PUT /admin/attendance/field-link/config` — read (signed-in) / save (admin.settings).
- `GET /admin/attendance/distance-report?from&to&site_id` — totals, per-site and rows;
  distances and counts only, never coordinates; admin.settings or attendance.read, region-scoped.
- `GET /admin/attendance/field-dashboard` — today's live card readings.
- `POST /admin/attendance/field-ask-draft` — sourced Ask draft, human review, writes nothing.

The EHS photo is an attachment-engine row (profile `attendance_ehs`: JPEG/PNG, EXIF stripped,
virus scan required, download audited, owner `attendance_entry`). The work order must be an
open corrective work order at the punch site. The link table is definer-only with forced RLS;
no new permission key.
