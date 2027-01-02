# Plan note for PR #1161: feat(menu): personal menu layout (N6 part 2, 0995)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1161-feat-menu-personal-menu-layout-n6-part-2.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 0995_sidebar_layout.sql, 995_sidebar_layout.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
