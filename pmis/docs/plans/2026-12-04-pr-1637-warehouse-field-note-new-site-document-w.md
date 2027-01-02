# Plan note for PR #1637: Warehouse field note: new site document with task/snag links, RMA order/region prefill (WH-10, migration 1592)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1637-warehouse-field-note-new-site-document-w.md`.

## Steps
1. Review the changed code listed in the spec note (14 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021339_wh_field_note_links.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
