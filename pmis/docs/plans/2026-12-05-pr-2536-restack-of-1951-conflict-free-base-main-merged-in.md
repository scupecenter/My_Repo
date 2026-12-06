# Plan: Restack of #1951: conflict-free (base main merged in)

Status: built and pushed as PR #2536; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1951`; base: `main`.

## Steps as built
1. 2caeb2894c B1: one contract baseline, BOQ wins (migration 3270), switch, item list source, spec, tests
2. f3a1536acb B1: fix the contract-baseline test, sign in an admin so the region gate opens
3. fe01f61913 docs: HANDOVER row

## Scope
- API files: 5; web files: 8; database files: 1; test files: 3; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
