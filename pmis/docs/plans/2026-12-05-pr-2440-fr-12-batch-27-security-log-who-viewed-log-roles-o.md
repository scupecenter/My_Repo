# Plan: FR-12 batch 27 (Security log, Who-viewed log, Roles on StandardTable)

Status: built and pushed as PR #2440; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/fr12-tablekit-27`; base: `feat/fr12-tablekit-26`.

## Steps as built
1. e0663aba89 feat(tables): Security log, Who-viewed log and Roles on the standard table (FR-12 batch 27)
2. 5ddceee3ad fix(web): import StandardTable in WarehouseLogistics

## Scope
- API files: 0; web files: 4; database files: 0; test files: 0; docs files: 1.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/fr12-tablekit-26`; this plan does not change it.
