# Plan: feat(dashboard): widget library picker, list and map kinds, overdue_share measure (R2-5)

Status: built and pushed as PR #2775; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restore/widget-kinds-chain`; base: `main`.

## Steps as built
1. d20912a863 feat(dashboard): widget library picker, list and map kinds, overdue_share measure (R2-5, migrations 4171+4172)
2. 8182606911 fix: rerun reds on widget-kinds-chain

## Scope
- API files: 4; web files: 7; database files: 2; test files: 1; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
