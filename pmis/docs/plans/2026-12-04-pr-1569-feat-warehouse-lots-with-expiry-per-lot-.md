# Plan note for PR #1569: feat(warehouse): lots with expiry per lot and first-expiry-first, off by default (item 7)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1569-feat-warehouse-lots-with-expiry-per-lot-.md`.

## Steps
1. Review the changed code listed in the spec note (19 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021731_warehouse_lots.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
