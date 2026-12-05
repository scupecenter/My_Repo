# Plan: Restore R3-9 task copy to another site (web half of closed #1175)

Status: built and pushed as PR #2762; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restore/r39-task-copy-site`; base: `main`.

## Steps as built
1. 43a0b0f472 Restore R3-9 task copy to another site (web half of closed #1175)

## Scope
- API files: 0; web files: 5; database files: 0; test files: 2; docs files: 3.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
