# Plan: test(web): ForecastImpact and useCurvePoints (stacked on #2380)

Status: built and pushed as PR #2401; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `test/forecast-impact-unit`; base: `feat/setting-impact-forecast-window`.

## Steps as built
1. 56f0adff93 test(web): ForecastImpact and useCurvePoints (stacked on #2380)
2. a94552409b chore(db): add missing db/sql mirror(s): 0941_setting_impact_preview

## Scope
- API files: 0; web files: 0; database files: 1; test files: 1; docs files: 1.
- Migration: yes, see the spec note. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/setting-impact-forecast-window`; this plan does not change it.
