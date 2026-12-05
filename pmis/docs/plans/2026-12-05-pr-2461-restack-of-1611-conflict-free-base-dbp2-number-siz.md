# Plan: Restack of #1611: conflict-free (base dbp2-number-size merged in)

Status: built and pushed as PR #2461; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1611`; base: `dbp2-number-size`.

## Steps as built
1. 8d0593ed34 dashboard: TV mode text size and optional tab rotation, off by default (DB-P3)
2. e44fb360f9 docs: DB-P3 spec, map row, fragment
3. b7a5c91fb5 HANDOVER row for #2461

## Scope
- API files: 0; web files: 6; database files: 0; test files: 2; docs files: 4.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `dbp2-number-size`; this plan does not change it.
