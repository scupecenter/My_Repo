# Plan note for PR #1791: feat(bi): daily call budget for the BI feed, off by default (m208 g)

Extracted from the diff against `feat/m208-bi-since`. It adds no scope. Spec note: `specs/pr-1791-feat-bi-daily-call-budget-for-the-bi-fee.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m208-bi-since`).

## Rollback
Revert the PR. The migration 1821_bi_feed_daily_budget.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
