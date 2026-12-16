# Low stock to a draft purchase request (automation item 3, m162)

Approved by the owner through Main (2026-11-28). Main confirmed the reading below at 20:58.

## Proposed spec
- Trigger: an item at or under its reorder level (`warehouse_reorder_limits`, shown as below on Warehouse > Reorder). The low-stock alert kind of PR #518 tells people when; PR #605 shows the stock card.
- Action: a "Draft purchase request" link on the row, for users who may create records. It opens the new Procurement form (request type PR) with the item, available, level and reorder quantity in the remark.
- Who and how: a person submits it, as in the shortage Draft button and the PM schedules ("nothing is created by a timer"). The record starts as an entry and follows the normal approval.
- Settings: none new. The level and quantity are the existing reorder limits; the alert is a rule in Settings > Automation > Rules.
- A timer that creates the record itself is NOT built: it needs a system actor and the owner's explicit word.

## Reuse and overlaps
- Reuses the shortage draft flow (`ShortageDraftLink`, `RegisterDrawer` prefill by `from`), `warehouse_reorder_limits` and the Reorder tab. No migration, no API change, no new table.
- Overlap: the shortage Draft button of the Procurement card (A10). Same form, different source.

## Build
Link and tip in `WarehouseLogistics.tsx`, `from=reorder` in `RegisterDrawer.tsx`, EN/AR strings, web tests, Playwright EN/AR spec.
