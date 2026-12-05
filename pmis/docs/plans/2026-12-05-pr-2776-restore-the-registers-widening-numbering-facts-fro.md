# Plan: Restore the registers-widening numbering facts from closed #484 (R11-2)

Status: built and pushed as PR #2776; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `docs/r11-2-restore-484`; base: `feat/registers-widening-spec`.

## Steps as built
1. ecd9661b11 docs: restore #484's numbering lines into the registers-widening spec (R11-2)

## Scope
- API files: 0; web files: 0; database files: 0; test files: 0; docs files: 3.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/registers-widening-spec`; this plan does not change it.
