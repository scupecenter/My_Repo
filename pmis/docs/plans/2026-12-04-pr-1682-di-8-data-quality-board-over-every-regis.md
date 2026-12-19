# Plan note for PR #1682: DI-8: data quality board over every register (re-land, stacked on #890)

Extracted from the diff against `feat/contractor-merge-reland`. It adds no scope. Spec note: `specs/pr-1682-di-8-data-quality-board-over-every-regis.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/contractor-merge-reland`).

## Rollback
Revert the PR. The migration 1640_quality_board.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
