# Plan note for PR #1886: FINAL-S1: per-register dashboard cards + gate covers card and auto-fill rules

Extracted from the diff against `build/final-s1-register-gate`. It adds no scope. Spec note: `specs/pr-1886-final-s1-per-register-dashboard-cards-ga.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/final-s1-register-gate`).

## Rollback
Revert the PR. The migration 1981_register_dashboard_cards.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
