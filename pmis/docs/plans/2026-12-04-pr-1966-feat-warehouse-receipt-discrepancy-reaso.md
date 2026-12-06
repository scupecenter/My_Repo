# Plan note for PR #1966: feat(warehouse): receipt discrepancy reason codes

Extracted from the diff against `feat/wh-b-asn`. It adds no scope. Spec note: `specs/pr-1966-feat-warehouse-receipt-discrepancy-reaso.md`.

## Steps
1. Review the changed code listed in the spec note (14 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh-b-asn`).

## Rollback
Revert the PR. The migration 3470_wh_discrepancy.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
