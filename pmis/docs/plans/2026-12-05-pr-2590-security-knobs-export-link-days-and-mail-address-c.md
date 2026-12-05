# Plan: Security knobs: export link days and mail address cap as guarded settings (4004)

Status: built and pushed as PR #2590; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/settings-security-knobs`; base: `feat/settings-gap-editors`.

## Steps as built
1. 15e2668400 Security knobs: export link days and mail address cap as guarded settings (migration 4004)
2. 4805b93a2e docs: HANDOVER and relations-map rows for the security knobs

## Scope
- API files: 3; web files: 6; database files: 1; test files: 1; docs files: 4.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/settings-gap-editors`; this plan does not change it.
