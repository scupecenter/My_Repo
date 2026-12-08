# C3-01: seed the link fills

Source: deep review area 3 row C3-01 (link fills ship empty, so the approval-time engine of 0772 never fires).

## Change (migration 5122)
- Procurement gets three plain fields in the section "Delivery and invoice": `latest_invoice_no` (text), `latest_invoice_date` (date), `delivered_date` (date). Additive, idempotent, typed by hand like any field; upload and download templates are re-synced.
- Three `register_link_fills` rows, all seeded OFF (`is_active = false`):
  - `invoices.procurement_record_id`: `invoice_no` to `latest_invoice_no`, `invoice_date` to `latest_invoice_date`.
  - `warehouse.procurement_order_id`: `doc_date` to `delivered_date`.
- The owner turns a row on in Settings > Registers > Fill linked records on approval. Nothing fires until then. No permission, grant or default change.

## Record-entry consumer (migration 9403)
Until 9403 the only consumer of the fills was the approval trigger, so while the source record was still being typed nothing happened. The door `register_link_fills_apply_pick` (contract 0.15.9403, `POST /registers/{key}/link-fills/apply`) applies the active rules of one link field right when the entry form picks the linked record: the same rules as the trigger (linked record still in `entry`, target field empty, typed values always win, an inactive rule never fires), the same `register_link_fill` audit kind, the note says the fill came from a pick. The values come only from the stored source record (`source_id`), which the door re-reads; caller-supplied values are never trusted, and the stored source must really name the linked record in its link field, otherwise nothing is filled (and nothing is echoed). The caller must hold create on the source register for the region of the linked record AND for the region of the source record; the write itself stays definer-side like the trigger. A record not yet saved has no stored values: the drawer applies the fills of its declared-link picks right after its first save (source = the new record), and the approval trigger stays the backstop. The record drawer also calls the door on a declared-link pick of a saved record and shows a short note when fields were filled.

## Open item for the owner (not built)
The trigger of 0772 writes only a target order still in `entry` (an approved record is never touched). These links require an APPROVED order (`register_links.target_state` defaults to `approved`), so while the order is already approved the rules cannot fire. Making them fire on approved orders means writing a new version of an approved record on approval of another record: a new access behavior on approved data, held for the owner's decision. Until then the three fields can still be typed by hand and the rules fire for any linked order that is still in entry.

## Tests
`apps/api/test/link-fills-seed.test.ts` (CI; no PostgreSQL in the build sandbox). `link-fills.test.ts` and `link-fills-apply.test.ts` now skip pairs already in the seed when they pick their test pair. 9403: `link-fills-apply-pick.test.ts` (the door rules, the re-read and link check of the source record, the source-region grant refusal and the audit note), web `src/pages/linkFillsPick.test.tsx` (first save applies the fills of the picked links and says so; silent when every rule is OFF; a record not yet saved is not asked; a saved record whose stored link does not name the picked order fills nothing) and the updated `settings/LinkFills.test.tsx` (the seeded rules, all OFF).
