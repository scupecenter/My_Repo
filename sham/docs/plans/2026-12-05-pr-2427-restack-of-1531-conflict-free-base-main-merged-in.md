# Plan: Restack of #1531: conflict-free (base main merged in)

Status: built and pushed as PR #2427; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1531`; base: `main`.

## Steps as built
1. 3eba63efc2 ENG-2 step 1: withdrawn document files in the recycle bin, read only
2. 6af83f28bc ENG-2 step 2: restore a withdrawn document file, merged sites in the bin (read only)
3. a0151338d8 ENG-2: renumber restore migration to 1454
4. 76bd83c3f8 fix: dedupe array elements dropped twice by union merge
5. 1bc72f546c HANDOVER row for #2427

## Scope
- API files: 5; web files: 7; database files: 3; test files: 3; docs files: 6.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
