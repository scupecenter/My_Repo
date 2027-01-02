# Report Center: calculated columns and colour rules (R4)

Spec note for PR #1690, extracted from the diff against its base branch (`feat/report-alerts-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: calculated columns and colour rules (R4)
- Base branch: `feat/report-alerts-v2`
- Size: 19 files changed, 357 insertions(+), 23 deletions(-)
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
- report layout (`apps/api/test/report-layout.test.ts`)
- adds calculated columns to rows, groups and totals; a divide by zero or a missing number is empty; unknown operands are ignored (`apps/api/test/report-layout.test.ts`)
- paints a cell by the first matching rule of its column and ignores a column the report lacks (`apps/api/test/report-layout.test.ts`)
- the PDF html carries the cell colours (`apps/api/test/report-layout.test.ts`)
- the run route accepts calc and colours, and refuses a bad one (`apps/api/test/report-layout.test.ts`)
- adds a calculated column and a colour rule, sends them with the run and paints the cells (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-html.ts`
- `apps/api/src/reports/report-layout.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/report-xlsx.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ReportLayoutPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/report-layout.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-rc-r4-calc-columns.md`
- `docs/reference/relations-map.md`
