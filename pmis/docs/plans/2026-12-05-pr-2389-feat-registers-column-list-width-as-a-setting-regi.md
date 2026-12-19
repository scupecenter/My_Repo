# Plan: feat(registers): column list width as a setting (registers widening by config, 2780)

Status: built and pushed as PR #2389; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/register-column-width`; base: `feat/registers-widening-spec`.

## Steps as built
1. 50b49eec4c feat(registers): list width of a column is a setting (registers widening by config, migration 2780)
2. bf1bba9a8b fix(registers): renumber migration 2780 to 2786 (2780 taken by #2039)

## Scope
- API files: 5; web files: 8; database files: 2; test files: 3; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/registers-widening-spec`; this plan does not change it.
