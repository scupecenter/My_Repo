# Plan note for PR #1968: feat(warehouse): SSCC pallet labels and scan to receive (migration 3550), default OFF

Extracted from the diff against `feat/wh-p2-packing-pallets`. It adds no scope. Spec note: `specs/pr-1968-feat-warehouse-sscc-pallet-labels-and-sc.md`.

## Steps
1. Review the changed code listed in the spec note (37 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh-p2-packing-pallets`).

## Rollback
Revert the PR. The migration 2451_asset_qr_labels.sql, 3550_wh_sscc_scan.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
