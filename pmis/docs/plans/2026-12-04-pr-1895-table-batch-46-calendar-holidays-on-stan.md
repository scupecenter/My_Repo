# Plan note for PR #1895: Table batch 46: Calendar holidays on StandardTable

Extracted from the diff against `feat/table-batch-45`. It adds no scope. Spec note: `specs/pr-1895-table-batch-46-calendar-holidays-on-stan.md`.

## Steps
1. Review the changed code listed in the spec note (19 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-batch-45`).

## Rollback
Revert the PR. The migration 1020_finance_aging_bands.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
