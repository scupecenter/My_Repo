# Plan note for PR #1833: Dashboard speed: ANALYZE the _dtask temp table in dash_build_tasks (re-land of #251, migration 1960)

Written in the verification pass from the diff against `main`. It adds no scope.

## Steps
1. Review the changed files listed in the spec note `specs/pr-1833-dashboard-speed-analyze-the-dtask-temp-t.md`.
2. Run the typecheck and the tests listed there in CI.
3. Check connections: migration numbers unique against main and open heads, strings in en and ar, contract changes.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Status
Draft PR. Not merged by this note.
