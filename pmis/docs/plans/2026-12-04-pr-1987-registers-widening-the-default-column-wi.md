# Plan note for PR #1987: Registers widening: the default column width is a setting (SUP-81, 0.15.3816)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1987-registers-widening-the-default-column-wi.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 3816_register_column_width.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
