# Report Center: canvas layout (R-10)

Spec note for PR #1698, extracted from the diff against its base branch (`feat/report-join-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: canvas layout (R-10)
- Base branch: `feat/report-join-v2`
- Size: 26 files changed, 248 insertions(+), 35 deletions(-)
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
- report canvas (`apps/api/test/report-canvas.test.ts`)
- keeps the order and width asked for and the full list as available_columns (`apps/api/test/report-canvas.test.ts`)
- skips unknown and repeated codes, and an empty or all-unknown canvas leaves the columns as they are (`apps/api/test/report-canvas.test.ts`)
- the schema takes at most 40 items, a code shape and three widths (`apps/api/test/report-canvas.test.ts`)
- places columns on the canvas: remove, reorder and widen, sends the canvas with the run and keeps the full list for the pool (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-html.ts`
- `apps/api/src/reports/report-layout.ts`
- `apps/api/src/reports/report-xlsx.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ReportCanvasPanel.tsx`
- `apps/web/src/components/ReportLayoutPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/report-canvas.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-report-center-canvas.md`
- `docs/changelog-fragments/2026-12-01-report-center-join.md`
- `docs/changelog-fragments/2026-12-01-report-center-r2-sources.md`
- `docs/changelog-fragments/2026-12-01-report-center-r3-designs.md`
- `docs/changelog-fragments/2026-12-01-report-center-r4-calc.md`
- `docs/changelog-fragments/2026-12-01-report-center-r5-drilldown.md`
- `docs/changelog-fragments/2026-12-01-report-center-r7-formats.md`
- `docs/changelog-fragments/2026-12-01-report-center-r9-alert.md`
- `docs/reference/relations-map.md`
