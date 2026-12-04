# Plan note for PR #1927: feat(training): G-8 b, training check on bulk assign, copy and Matrix save

Extracted from the diff against `feat/g8-training-assign-warning`. It adds no scope. Spec note: `specs/pr-1927-feat-training-g-8-b-training-check-on-bu.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/g8-training-assign-warning`).

## Rollback
Revert the PR. The migration 1501_status_update_teams_list.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
