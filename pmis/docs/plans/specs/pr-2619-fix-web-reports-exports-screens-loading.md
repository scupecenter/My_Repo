# fix(web): reports/exports screens loading+error states, define text-bad/text-warn

Spec note for PR #2619, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): reports/exports screens loading+error states, define text-bad/text-warn
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/ContractorsReports.tsx`
- `apps/web/src/pages/reportsScreensStates.test.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
## Tests
- `apps/web/src/pages/reportsScreensStates.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-reports-screens-states.md`
