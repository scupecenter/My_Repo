# Plan note for PR #1591: Items 22/4/10: locks overview, QR labels, warehouse bins (draft, off by default, stacked on #1552)

Extracted from the diff against `feat/eng10-eng14-locks-ocr`. It adds no scope. Spec note: `specs/pr-1591-items-22-4-10-locks-overview-qr-labels-w.md`.

## Steps
1. Review the changed code listed in the spec note (34 runtime file(s), 10 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/eng10-eng14-locks-ocr`).

## Rollback
Revert the PR. The migration 1490_locks_overview.sql, 1491_warehouse_item_bins.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
