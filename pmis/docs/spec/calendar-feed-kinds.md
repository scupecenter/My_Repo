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

Item 13 follow-up (migration 1530)
- Three more kinds, all off by default, own rows only (records the person created): issue_due (open issues, no resolution date), invoice_due (unpaid), deliverable_due (not accepted). Each is a line on the record's due_date.
- One line per equipment: a PM schedule on the Tools & Equipment register whose data names an equipment_no the person holds, with the same next due date as the equipment record, shows only the calibration line.
- My Work shows a small status door next to the ICS button: feed on or off and the last read date, linking to Profile where the link is managed.
- In-app timeline on My Work (WH-13): a card listing my dated lines of the next 30 days, the same lines my feed carries. A new definer read `calendar_feed_events_me()` is made from the current text of `calendar_feed_events(text)`, with the token lookup replaced by the signed-in person; own rows only, no write, not counted as a feed read. EXECUTE goes to the app role only. Endpoint `GET /me/calendar-timeline`.
