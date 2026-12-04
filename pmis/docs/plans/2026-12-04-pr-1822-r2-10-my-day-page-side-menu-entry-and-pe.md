# Plan note for PR #1822: R2-10: My day page, side-menu entry and per-block switches (migration 1846)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1822-r2-10-my-day-page-side-menu-entry-and-pe.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1846_my_day_menu_blocks.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
