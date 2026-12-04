# Plan note for PR #1844: Rebuild: XL-7 g2 row grouping on the register grid

Extracted from the diff against `feat/register-groups-g1-r`. It adds no scope. Spec note: `specs/pr-1844-rebuild-xl-7-g2-row-grouping-on-the-regi.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/register-groups-g1-r`).

## Rollback
Revert the PR. The migration 1411_grid_groups.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
