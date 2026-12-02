# U-25: one availability and calendar read model (step 1)

Source: unification proposal U-25 (unification-opportunities-2026-12-02). Approved by Ahmed; built by the idle-agent assignment.

## Spec
`calendar_events(p_from date, p_to date, p_site uuid default null)` returns one row shape for the dated lines of vehicles and people:
`source, kind, ref_id, who_user_id, vehicle_entity_id, site_id, title, from_date, to_date` (dates inclusive, `title` a fixed code, never record text).

| kind | store | rule |
|---|---|---|
| vehicle_booking | vehicle_reservations (0076) joined to its booking record | state reserved, period as dates |
| field_trip | register car_dispatcher, record_type booking | current, not cancelled or rejected |
| vehicle_inspection, vehicle_insurance | register car_dispatcher vehicles | inspection_date, insurance_expiry |
| meeting | register meetings | meeting_date, organiser as the person |
| tool_calibration | register tools_equipment | next_due_date, custodian as the person |
| dlp_end | register warranty_dlp | end_date |
| holiday | holidays (work calendars) | reference data, readable by the application role |
| absence | absences, only through `rsn_visible_absences()` | the caller's own, those of the people they lead, all for a System Admin (the rule of the absences API) |

The function is `SECURITY INVOKER`: the caller sees exactly what their own row security shows. It reads only `register_records` and `vehicle_reservations`, which the application role can already read.

## Step 3a (released by the owner at 01:07, no widening)
Holidays are reference data the application role already reads. Absences are read only through `rsn_visible_absences()` (0140), the reader behind the absences API: own, the people the caller leads (`rsn_leads_person`), all for a System Admin. The branch is skipped without a signed-in actor and when a site filter is given (an absence has no site). It cannot show an absence that `GET /absences` would not.

Step 3b (same release): daily plan (the plan rows of the day, the region row security of 0148), SLA due dates (the due date of every task still open, the region row security) and PM schedules (the next due date of an active schedule, only for a register the caller may view - the rule of GET /settings/pm-schedules, 0261).
Capacity stays out: the weekly capacity plan is computed by the API from open tasks and the `capacity.plan` setting (0666); there are no stored dated rows, so a branch would mean porting that computation to SQL - new logic, not an existing reader.

## Plan
1. Step 1 (this PR, migration 4031): the function and its test.
2. Step 2: the personal calendar feed (`calendar_feed_events`) and the conflict warnings (`save-warnings`, field trip check) read `calendar_events` instead of their own SQL. Output of the feed stays byte-identical, proven by the existing feed tests.
3. Step 3: the definer-only stores, after the owner's decision.

## Not changed
No table, setting key, role or permission; no widening of who sees what. One `EXECUTE` grant for the new read function (definer and application role), as for `alias_norm` and `entity_alias_resolve`. No existing function or endpoint changes.
