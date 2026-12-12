# Plan note for PR #1638: feat(warehouse): preferred supplier on the draft purchase request (WH-10, migration 1598)

Extracted from the diff against `feat/wh10-item-suppliers`. It adds no scope. Spec note: `specs/pr-1638-feat-warehouse-preferred-supplier-on-the.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh10-item-suppliers`).

## Rollback
Revert the PR. The migration 1598_wh_vendor_line.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
