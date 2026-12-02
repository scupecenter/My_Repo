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

The function is `SECURITY INVOKER`: the caller sees exactly what their own row security shows. It reads only `register_records` and `vehicle_reservations`, which the application role can already read.

## Not in step 1, and why
Absences, holidays and work calendars, the daily plan, preventive-maintenance schedules, capacity and SLA due dates are readable by the application role only through definer functions with their own access checks. Reading them in one function would decide who sees whose absence or plan, a rights decision for the owner. They join as extra branches once Ahmed decides (each branch keeps the existing check of its own reader).

## Plan
1. Step 1 (this PR, migration 4031): the function and its test.
2. Step 2: the personal calendar feed (`calendar_feed_events`) and the conflict warnings (`save-warnings`, field trip check) read `calendar_events` instead of their own SQL. Output of the feed stays byte-identical, proven by the existing feed tests.
3. Step 3: the definer-only stores, after the owner's decision.

## Not changed
No table, setting key, role or permission. One `EXECUTE` grant for the new read function (definer and application role), as for `alias_norm` and `entity_alias_resolve`. No existing function or endpoint changes.
