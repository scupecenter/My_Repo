# Plan note for PR #1409: TA-8 layer 2: shared default conditional formatting rules per table (stacked on #1188)

Extracted from the diff against `build/r3-40-cond-format-all`. It adds no scope. Spec note: `specs/pr-1409-ta-8-layer-2-shared-default-conditional-.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/r3-40-cond-format-all`).

## Rollback
Revert the PR. The migration 1004_table_format_default.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
