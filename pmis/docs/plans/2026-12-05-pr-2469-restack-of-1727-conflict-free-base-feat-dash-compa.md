# Plan: Restack of #1727: conflict-free (base feat/dash-compare-ops-asof merged in)

Status: built and pushed as PR #2469; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1727`; base: `feat/dash-compare-ops-asof`.

## Steps as built
1. 8558bd50e5 feat(dashboard): map marker for sites that reached a milestone since the earlier day, hover hint for the ops chips (DB-P10b step 2b)
2. 8ae88d19db Customer doc: dashboard map sites reached since the earlier date (EN/AR)
3. 0bea35f890 HANDOVER row for #2469

## Scope
- API files: 2; web files: 6; database files: 1; test files: 1; docs files: 4.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/dash-compare-ops-asof`; this plan does not change it.
