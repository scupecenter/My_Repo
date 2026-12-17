# Plan note for PR #1619: Item 12: contract end date drift check and quiet-time/digest tests (draft)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1619-item-12-contract-end-date-drift-check-an.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1580_contract_end_drift.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
