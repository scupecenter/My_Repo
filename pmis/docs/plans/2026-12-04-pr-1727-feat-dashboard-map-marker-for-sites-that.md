# Plan note for PR #1727: feat(dashboard): map marker for sites that reached a milestone since the earlier day (DB-P10b step 2b), stacked on #1717

Extracted from the diff against `feat/dash-compare-ops-asof`. It adds no scope. Spec note: `specs/pr-1727-feat-dashboard-map-marker-for-sites-that.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/dash-compare-ops-asof`).

## Rollback
Revert the PR. The migration 1801_dash_milestones_done.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
