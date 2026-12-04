# Plan note for PR #1063: feat(web): multi-level grouping saved with the view (0992)

Extracted from the diff against `feat/table-groupby`. It adds no scope. Spec note: `specs/pr-1063-feat-web-multi-level-grouping-saved-with.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-groupby`).

## Rollback
Revert the PR. The migration 0992_view_group_levels.sql, 992_view_group_levels.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
