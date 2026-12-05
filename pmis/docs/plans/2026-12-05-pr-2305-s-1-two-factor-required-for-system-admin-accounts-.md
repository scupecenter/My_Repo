# Plan: S-1: two-factor required for System Admin accounts (rebuild of #854, migration 3011)

Status: built and pushed as PR #2305; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `rebuild/mfa-admins`; base: `main`.

## Steps as built
1. 0ac4c0c973 S-1: two-factor required for System Admin accounts (rebuild of #854, migration 3011)

## Scope
- API files: 4; web files: 11; database files: 1; test files: 2; docs files: 4.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
