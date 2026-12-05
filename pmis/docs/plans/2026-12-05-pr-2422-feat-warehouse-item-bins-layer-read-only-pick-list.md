# Plan: feat(warehouse): item bins layer + read-only pick list of a delivery document (WH-10, re-stacked)

Status: built and pushed as PR #2422; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/wh10-pick-list-restacked`; base: `feat/wh10-store-stock`.

## Steps as built
1. 56226dcc36 feat(item10): migration 1447 warehouse_item_bins (per item per store), setting, writer, list, max_level
2. bf28330cd1 feat(warehouse): item 10 bins API + web (settings, dialog, column, QR line), contract 0.15.1448
3. e954cb11a5 chore: renumber items 22/10 to 1490/1491, contract 0.15.1490-1492
4. 1dfe3478f7 test(item10): API DB test for bins and top level (runs in CI)
5. 37bccb870f feat(warehouse): read-only pick list of a delivery document (WH-10, contract 0.15.1595)
6. ae747d6f5b fix: regenerate schema.d.ts and repair union-merge damage
7. 5fe578768a chore(contract): bump claim 0.15.1491->0.15.4973 (5L) (contract number collision, F5)
8. f3f894c68a Migration 1491 warehouse_item_bins: same bytes as the first PR that carries it; db/sql mirror identical
9. 7a6d5e8601 5104_wh_lots_radar_reset: radar with the 1450 options plus lots, and the reset-plan row for wh_movement_lots (same bytes as the other warehouse stacks)
10. f9b82363f0 fix(web): no Date.now during render in StockLots; type test capture

## Scope
- API files: 8; web files: 11; database files: 2; test files: 6; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/wh10-store-stock`; this plan does not change it.
