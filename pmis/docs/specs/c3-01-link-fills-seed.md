# C3-01: seed the link fills

Source: deep review area 3 row C3-01 (link fills ship empty, so the approval-time engine of 0772 never fires).

## Change (migration 5122)
- Procurement gets three plain fields in the section "Delivery and invoice": `latest_invoice_no` (text), `latest_invoice_date` (date), `delivered_date` (date). Additive, idempotent, typed by hand like any field; upload and download templates are re-synced.
- Three `register_link_fills` rows, all seeded OFF (`is_active = false`):
  - `invoices.procurement_record_id`: `invoice_no` to `latest_invoice_no`, `invoice_date` to `latest_invoice_date`.
  - `warehouse.procurement_order_id`: `doc_date` to `delivered_date`.
- The owner turns a row on in Settings > Registers > Fill linked records on approval. Nothing fires until then. No permission, grant or default change.

## Open item for the owner (not built)
The trigger of 0772 writes only a target order still in `entry` (an approved record is never touched). These links require an APPROVED order (`register_links.target_state` defaults to `approved`), so while the order is already approved the rules cannot fire. Making them fire on approved orders means writing a new version of an approved record on approval of another record: a new access behavior on approved data, held for the owner's decision. Until then the three fields can still be typed by hand and the rules fire for any linked order that is still in entry.

## Tests
`apps/api/test/link-fills-seed.test.ts` (CI; no PostgreSQL in the build sandbox). `link-fills.test.ts` and `link-fills-apply.test.ts` now skip pairs already in the seed when they pick their test pair.
