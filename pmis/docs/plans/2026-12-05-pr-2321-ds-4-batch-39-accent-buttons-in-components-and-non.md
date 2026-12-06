# Plan: DS-4 batch 39: accent buttons in components and non-security pages on Button

Status: built and pushed as PR #2321; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `ds4/accent-components-pages`; base: `ds4/settings-accent-buttons`.

## Steps as built
1. 43f7fd32ab DS-4 batch 39: accent buttons in components and non-security pages on Button
2. 314f785814 docs: spec note for #2321, from the PR's own code and commits (additive)
3. 4d605ba9cc fix(web): reference rv inside Chooser rows memo (exhaustive-deps warning reds CI lint)

## Scope
- API files: 0; web files: 44; database files: 0; test files: 0; docs files: 3.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `ds4/settings-accent-buttons`; this plan does not change it.
