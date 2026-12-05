# Plan: U-21 step 2: parties picker in the web

Status: built and pushed as PR #2364; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/u21-parties-web`; base: `feat/u21-parties-picker`.

## Steps as built
1. 73083d652d docs(unify): U-21 parties spec and plan
2. 05ddc0de27 docs(unify): U-21 spec corrected: no staff twin, visibility is one rule
3. 91f768dc68 docs: neutral wording, no approval claim in repo text
4. 34886b1f8a feat: U-21 step 2, the parties picker in the web (PartyPicker + alias adoption)
5. 19169a7906 fix(web): import schema components in parties api

## Scope
- API files: 0; web files: 6; database files: 0; test files: 2; docs files: 4.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/u21-parties-picker`; this plan does not change it.
