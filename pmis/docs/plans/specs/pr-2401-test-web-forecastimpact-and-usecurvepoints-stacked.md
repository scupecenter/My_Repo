# test(web): ForecastImpact and useCurvePoints (stacked on #2380)

Spec note for PR #2401, written from the diff of its own commits (not already on main or on its base branch `feat/setting-impact-forecast-window`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: test(web): ForecastImpact and useCurvePoints (stacked on #2380)
- Head branch: `test/forecast-impact-unit`; base branch: `feat/setting-impact-forecast-window`
- Migration: `db/sql/0941_setting_impact_preview.sql`
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 2
  - 56f0adff93 test(web): ForecastImpact and useCurvePoints (stacked on #2380)
  - a94552409b chore(db): add missing db/sql mirror(s): 0941_setting_impact_preview

## Files
API:
- none

Web:
- none

Database:
- `db/sql/0941_setting_impact_preview.sql`

Tests:
- `apps/web/src/components/forecastImpact.test.tsx`

Docs:
- `docs/changelog-fragments/2026-12-03-forecast-impact-tests.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
