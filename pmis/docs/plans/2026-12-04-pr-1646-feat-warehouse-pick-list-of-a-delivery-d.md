# Plan note for PR #1646: feat(warehouse): pick list of a delivery document (WH-10, no migration)

Extracted from the diff against `feat/wh10-store-stock`. It adds no scope. Spec note: `specs/pr-1646-feat-warehouse-pick-list-of-a-delivery-d.md`.

## Steps
1. Review the changed code listed in the spec note (51 runtime file(s), 14 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh10-store-stock`).

## Rollback
Revert the PR. The migration 202701021745_entity_locks_site_document.sql, 1471_document_text_ocr.sql, 202701021747_locks_overview.sql, 202701021748_warehouse_item_bins.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
