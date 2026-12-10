# Plan: feat(dashboard): a health score per site (restore #591)

Status: built and pushed as PR #2767; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restore/site-health`; base: `main`.

## Steps as built
1. 073936958f feat(dashboard): a health score per site (restore #591)

## Scope
- API files: 5; web files: 11; database files: 1; test files: 3; docs files: 4.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
