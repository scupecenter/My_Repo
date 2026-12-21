# RMA supplier link and movement prefill (WH-11)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Migration 1517 (mirror `db/sql/1517_wh_rma_supplier_party.sql`), API 0.15.1517. Additive.

## What
- A supplier return (RMA) can name a supplier party: optional `wh_rma.supplier_party_id` (external party of type supplier, active). The supplier text stays the field people read. It is filled from the party name when the form leaves it empty, and stays editable. A party or a text is required.
- The form offers the party picker (`GET /warehouse/rma/suppliers`) and a draft: choosing the item reads `GET /warehouse/rma/prefill?item_id`, which returns the latest "returned to supplier" quarantine exit of the item that has no RMA yet (movement id, the quantity of its line) and the supplier of the item's latest RMA. Only empty fields are filled; nothing is written until the person saves.
- The movement id is stored on the RMA (`movement_id` already exists).

## Choices
- Off/optional by nature: with no party chosen nothing changes; the picker shows only when the company list has supplier parties.
- Existing RMAs keep their text; no backfill.
- `wh_rma_create` gets one trailing argument. The old 6-argument function is renamed `wh_rma_create_base` and loses its app-role EXECUTE; the 7-argument function with the same name takes the same app-role EXECUTE. No new door and no new grant to any other role. The prefill and the picker are plain reads under the caller's row level security.
- Out of scope: "RMA supplier pre-fill from order or region vendor" in WH-10; the order link is not built here.

## Not run
SQL and the DB test in `warehouse-logistics.test.ts` need Postgres and were not run locally.
