# Plan note for PR #1600: feat(ui): QR labels for register records and warehouse items (WH-4)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1600-feat-ui-qr-labels-for-register-records-a.md`.

## Steps
1. Review the changed code listed in the spec note (58 runtime file(s), 12 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021334_entity_locks_site_document.sql, 1471_document_ocr_options.sql, 202701021335_locks_overview.sql, 202701021336_warehouse_item_bins.sql, 202701021337_ui_qr_labels.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
