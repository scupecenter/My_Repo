# Plan note for PR #1070: feat(dashboard): Issues by cause card, every in-delivery site by its stage cause (decision 6 item 2, 0980)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1070-feat-dashboard-issues-by-cause-card-ever.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 0980_dash_issue_causes.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
