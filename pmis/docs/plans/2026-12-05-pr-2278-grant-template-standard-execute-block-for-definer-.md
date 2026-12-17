# Plan: GRANT-TEMPLATE: standard EXECUTE block for definer functions + report-only scanner

Status: built and pushed as PR #2278; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `grant-template`; base: `main`.

## Steps as built
1. b0d9e5e9ab GRANT-TEMPLATE: standard EXECUTE block for definer functions and a report-only scanner

## Scope
- API files: 0; web files: 0; database files: 0; test files: 1; docs files: 3.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
