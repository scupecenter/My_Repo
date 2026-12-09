# FINAL-T4: more alerts for new registers (decision 4, item 4)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Decision 4, item 4. Two parts. Part 1 is built here. Part 2 is a spec of options only and is not built.

## What was already covered

| Need | Where it is | State |
|---|---|---|
| SLA breach | #641, migration 0672 | built |
| Reminder for a record without a request or contractor link | alert kind `link_empty`, migration 1083 | built |
| Expiry of any register date | alert kind `date_approaching` (0700) | built |
| Warranty and DLP ending | `dlp_ending` (1086) | built |
| Lease expiry | expiry radar (0360), register `acquisition` | built |
| Expiry of a warehouse item | no date existed on the item | built here (part 1) |

## Part 1: warehouse item expiry (built, migration 1367)

- `warehouse_items.expiry_date date NULL`. Optional. Written by the existing item writer (`admin_save_warehouse_item`, `POST` and `PATCH /warehouse/items`), shown in the answer (`wh_item_json`), audited and restorable from the item history like the other item fields.
- The setting `expiry.radar` gets the entry `warehouse` with field `expiry_date` and lead days 30, 14 and 7 (added only when absent, so an admin edit stays).
- `expiry_radar_notify` (0360) gets one branch for that entry: active items whose date is within the largest lead time. One in-app notice per item, date and lead step, same title form as the register notices, to the holders of the Matrix row of the `warehouse` register in each region. A changed date is a new notice. Past dates give nothing. Notices only: no stock, item or date changes.
- Web: the item form and the item list show the date (EN and AR labels, a hint line with the lead days). The column is part of the column locks and of the history restore.
- No new table, endpoint, grant or permission. The definer already reads `warehouse_items`, `regions` and the Matrix tables. No data-reset change (a column of an existing table). E-mail of the notices follows the existing rule: only if an admin adds the kind `expiry_radar` to `mail.notification_kinds`.
- Follow-up (not in this change): the dashboard alerts strip reads `expiry.radar` for register records only, so it does not count warehouse items yet.

Tests: `apps/api/test/warehouse-item-expiry.test.ts` (writer round trip with audit and a bad date; radar once per step, active items only, past and empty dates quiet, a non-holder gets nothing, a changed date is a new notice, nothing is changed). Web: no new test file; the form field uses the same `DateInput` as the item custom date columns.

## Part 2: automatic snag from a failed test or an NCR (spec only, not built)

Today a failed test or an NCR can be linked to a snag by hand, and the alert kinds only notify. The decision asks whether the system should open the snag itself. Options:

1. System actor (recommended). When a test result is recorded as failed, or an NCR is raised, and the record has no snag link, an internal system actor creates one snag and links it. It is marked as system in the audit trail, happens once per record, is OFF by default, and is switched on per register in Settings > Alert rules. No permission is widened: the actor writes through the existing snag writer and the records stay visible only to the people who see the register today.
2. A task for the Matrix holders instead of a snag. Nothing is created in the snag register; the holders get a task to open the snag themselves.
3. Keep notify-only (the current state).

Why option 1: it is the only one that cannot be missed, and the switch keeps it from surprising anyone.

Open questions for the owner:
- The actor name shown on automatically raised snags.
- Whether an NCR rejection uses the same path as a failed test.
- What happens when the result is later corrected: close the snag, notify, or leave it.

Nothing in part 2 is built until the owner chooses.

## Done (verified 2026-12-09)

- 1367_warehouse_item_expiry + mirror: warehouse_items.expiry_date, the expiry.radar warehouse entry with lead days, the radar branch (49 identifier hits)
- warehouse-item-expiry.test.ts. Part 2 is a declared options-only spec, not a build point
