# Report Center: join between two sources

Spec note for PR #1697, extracted from the diff against its base branch (`feat/report-sources-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: join between two sources
- Base branch: `feat/report-sources-v2`
- Size: 18 files changed, 240 insertions(+), 23 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- report join (`apps/api/test/report-join.test.ts`)
- matches ignoring case and spaces, keeps unmatched left rows for left, multiplies on several matches, and prefixes right columns (`apps/api/test/report-join.test.ts`)
- inner keeps matches only; the row limit truncates; a missing key column gives null (`apps/api/test/report-join.test.ts`)
- the run route refuses a join with itself, with the ranking and with a bad shape (`apps/api/test/report-join.test.ts`)
- joins the report with a second source, sends the join with the run and shows the joined column (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-designs.service.ts`
- `apps/api/src/reports/report-join.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ReportLayoutPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/report-join.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-rc-join.md`
- `docs/reference/relations-map.md`
