# Plan: fix(access): refresh the unopenable-modules note after a one-click View grant (N-045G follow-up)

Status: built and pushed as PR #2584; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `fix/n045-unopenable-refresh`; base: `main`.

## Steps as built
1. 3fcf9f5d1c fix(access): refresh the unopenable-modules note after a one-click View grant (N-045G follow-up)
2. f0a8a9951b docs: spec note for #2584, from the PR's own code and commits (additive)

## Scope
- API files: 0; web files: 1; database files: 0; test files: 1; docs files: 3.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
