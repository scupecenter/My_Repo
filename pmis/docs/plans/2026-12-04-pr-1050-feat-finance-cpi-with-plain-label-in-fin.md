# Plan note for PR #1050: feat(finance): CPI with plain label in Finance hub and a dashboard CPI card

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1050-feat-finance-cpi-with-plain-label-in-fin.md`.

## Steps
1. Review the changed code listed in the spec note (20 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1052_dash_ops_cpi.sql, 3818_dash_index_texts.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
