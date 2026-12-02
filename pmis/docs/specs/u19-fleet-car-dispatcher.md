# U-19: Fleet and car_dispatcher overlap (check result)

Source: unification proposal U-19 (unification-opportunities-2026-12-02), marked "Check first". Approved by Ahmed; built by the idle-agent assignment. Read on main, 2026-12-03.

## Question
Is `vehicle_reservations` only an old store that can fold into `car_dispatcher` records, or does it serve availability?

## What the code shows
- The booking is a `car_dispatcher` register record. That stays the one place a booking lives (dates, driver, state, audit).
- `vehicle_reservations` (migration 0076, mirror `db/sql/075_assignments_fleet_advances.sql`) is written only by the booking trigger of 0076, never by the API or `pmis_app` (it holds SELECT only):
  - it inserts a `reserved` row when a booking reaches its reserving state (0076 line 625),
  - it releases the row when the booking is cancelled, closed or its dates change (lines 619 and 657).
- The table carries `vehicle_reservations_no_overlap`, a btree_gist EXCLUDE on (vehicle, period) where state = reserved. That is what makes a double booking impossible at the database (409 `vehicle_already_reserved`). A register record cannot enforce that.
- Readers: the booking checks (0076 line 547), `GET /fleet/availability` (0076 line 779, `FleetService.availability`), the data reset (`settings-data-reset.test.ts`).
- Tests: `assignments-fleet.test.ts` covers the overlap refusal, the release and the audit row.

## Verdict
`vehicle_reservations` is live and serves availability. It is not an old copy of the booking. Folding it into the records would remove the overlap guarantee.

## Decision
- Keep the table as the derived availability store of `car_dispatcher`. One booking record, one derived reservation row, written by one trigger.
- No migration, no data change, no code change in this item.
- `fleet.controller.ts` and `fleet.service.ts` stay: they are the booking helpers (extend, top-up, trip request) and the availability read over that store. They add no second booking table.
- U-25 (availability and calendar read model) reads `vehicle_reservations` as the vehicle source of truth.

## Left open
None for U-19. If the booking trigger is ever replaced, the EXCLUDE constraint must move with it.
