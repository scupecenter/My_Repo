# feat(calendar): more kinds in the personal calendar feed (ENG-8, 1444, 0.15.1444)

Status: BUILT locally, draft PR. Product: Telecom Site Delivery Workspace.

What it adds
- ui.features section `calendar_feed` with six switches, all off by default: dlp_end, tool_calibration, meeting, field_trip, vehicle_due, pm_due. Settings > Screens > Interface, EN/AR with hints, saved with a reason and audited.
- `calendar_feed_events(text)` gains one UNION branch per kind, own rows only. The helper `calendar_feed_kind_on(text)` reads the switch.
- Sources reused: warranty/DLP register (1137), tools register (0597), meetings (0057), car_dispatcher bookings, pm.schedules (0261, creator of last_record_id).

Choices
- No new table, endpoint or grant. Own rows only, so no new visibility rule.
- pm_due uses the schedule's next due date for schedules whose last record the user created.
- Feed writer only gains kind names; the ICS format is unchanged.
