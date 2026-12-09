# Plan note for PR #1951: B1: one contract baseline, the BOQ register wins (warehouse)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1951-b1-one-contract-baseline-the-boq-registe.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 3270_contract_baseline.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
