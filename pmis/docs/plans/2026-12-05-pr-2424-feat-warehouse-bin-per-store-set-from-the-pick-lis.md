# Plan: feat(warehouse): bin per store, set from the pick list (WH-10, migration 1602, re-stacked)

Status: built and pushed as PR #2424; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/wh10-store-bins-restacked`; base: `feat/wh10-pick-list-restacked`.

## Steps as built
1. 74d1826d0c feat(warehouse): bin per store table and writer, pick list reads the store bin first (WH-10, migration 1602)
2. c77f69d51c feat(warehouse): set the bin of an item in a store from the pick list, API and tests (WH-10, 1602)
3. 34d206522c test(warehouse): success path of the bin per store; neutral grant wording (1602)
4. 3d003750ab fix: regenerate schema.d.ts and repair union-merge damage
5. 7252d7dfd2 HANDOVER row for #2424
6. 0730be8c75 Migration 1491 warehouse_item_bins: same bytes as the first PR that carries it; db/sql mirror identical
7. 4c1071a602 5104_wh_lots_radar_reset: radar with the 1450 options plus lots, and the reset-plan row for wh_movement_lots (same bytes as the other warehouse stacks)
8. e726c402a5 fix(web): no Date.now during render in StockLots; type test capture

## Scope
- API files: 6; web files: 7; database files: 3; test files: 4; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/wh10-pick-list-restacked`; this plan does not change it.
