# Plan: Restack of #2029: export link life and import chunk failures

Status: built and pushed as PR #2502; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/pr2029`; base: `settings-ui/s2-date-format`.

## Steps as built
1. 0f619910c5 feat(settings): export link life in files.limits (migration 2776, now 5090)
2. 0cbbdf8324 docs: HANDOVER row and Arabic changelog fragment (#2029)
3. ece854e588 feat(settings): import chunk failures in files.limits (item 6, migration 2777, now 5091)
4. 6ce3c3eeaa chore(migrations): renumber 2774 -> 4913 (migration number collision, MIG-COLLISIONS)
5. 17a70e8a8d chore(contract): bump claim 0.15.2774->0.15.4913 (4L) (contract number collision, F5)

## Scope
- API files: 7; web files: 5; database files: 3; test files: 2; docs files: 4.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `settings-ui/s2-date-format`; this plan does not change it.
