# Plan note for PR #1833: Dashboard speed: ANALYZE the _dtask temp table in dash_build_tasks (re-land of #251, migration 1960)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1833-dashboard-speed-analyze-the-dtask-temp-t.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1960_dash_tasks_analyze.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
