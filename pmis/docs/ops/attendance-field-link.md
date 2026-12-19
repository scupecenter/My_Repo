# Attendance field link (ISDP-07, migration 9957)

Links a GPS clock-in to the explicitly chosen task, its site, an Approved/Active Permit to Work,
the contractors team, an EHS photo and the team count/members, with an aggregated distance
report. Carrier: #3030 (the Permit to Work carrier), inside the existing attendance owner.

Already there and reused, not rebuilt: GPS clock-in/out with site, auto task and distance (9416),
shifts and holidays (9417), off-site approvals (9418), the central notifications unit, the
attachment engine (9934), the `permit_to_work` register (4136) and the `contractors` register
(company/team/contract record types).

## Settings

`attendance.config.field_link`, default **off** (`enabled: false`). Once an admin enables it
(Settings door `PUT /admin/attendance/field-link/config`, admin.settings, reason, If-Match,
audited), a link requires an explicit task choice, a site, a Permit to Work, an EHS photo, a
contractors team and a team count unless the admin relaxes a requirement. The permit must cover
the punch day and the team must be active by default. `max_team_count` (100),
`link_window_days` (7), `offline_enabled`, `notify_on_link`, `notify_out_of_range`,
`auto_flag_out_of_range` (an out-of-range link waits for the existing off-site decision),
`distance_report_enabled` and `ai_draft_enabled` (default off) complete the set.

## Doors

- `GET /me/attendance/field-options?site_id` — my open tasks planned for today, current
  Approved/Active permits at the site covering today, and current active contractor teams.
  Permit/team labels stay inside the caller's view regions for those registers.
- `POST /me/attendance/clock-in-field` — atomic GPS clock-in plus link (phone/offline queue,
  idempotent by `client_action_id` + `link_client_action_id`). If the link is refused, no punch
  is left behind.
- `POST /me/attendance/entries/{id}/field-link` — link an existing own punch.
- `GET/PUT /admin/attendance/field-link/config` — read (signed-in) / save (admin.settings).
- `GET /admin/attendance/distance-report?from&to&site_id` and `.csv` — totals and aggregates by
  site, day, task, Permit to Work and contractors team, plus capped rows; distances and counts
  only, never coordinates; admin.settings or attendance.read, region-scoped.
- `GET /admin/attendance/field-dashboard` — today's live card readings.
- `POST /admin/attendance/field-ask-draft` — sourced AI/Ask draft, human review, writes nothing.

The explicit task choice is authoritative for reporting; the punch row stays immutable. The EHS
photo is an attachment-engine row (profile `attendance_ehs`: JPEG/PNG, EXIF stripped, virus scan
required, download audited, owner `attendance_entry`). The link table is definer-only with forced
RLS; no new permission key. Automation: central notifications plus the outbound
`attendance_field_linked` event (ids and distance only).
