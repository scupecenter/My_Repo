# Plan: E3 rollout F: last raw selects to the shared Select (DAY1-27)

Status: built and pushed as PR #2197; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/select-chooser-rollout-f`; base: `feat/select-chooser-rollout-e`.

## Steps as built
1. 3c52f2da92 E3 rollout F: last four raw selects to the shared Select (DAY1-27, decRC-1 complete)
2. 8ae93e6af8 E3 rollout F: the 28 remaining raw selects in 17 files move to the shared Select (DAY1-27)
3. c50849157f fix(web): ChooserSelect imports; widen option, filter and test helper types for the rollout

## Scope
- API files: 0; web files: 26; database files: 0; test files: 1; docs files: 2.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/select-chooser-rollout-e`; this plan does not change it.
