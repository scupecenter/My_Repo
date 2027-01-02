# Report Center: saved report designs (R3, migration 1670)

Spec note for PR #1694, extracted from the diff against its base branch (`feat/report-calc-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: saved report designs (R3, migration 1670)
- Base branch: `feat/report-calc-v2`
- Size: 21 files changed, 728 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021811_report_designs.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /reports/designs (`apps/api/src/reports/reports.controller.ts`)
- PUT /reports/designs (`apps/api/src/reports/reports.controller.ts`)
- DELETE /reports/designs/:id (`apps/api/src/reports/reports.controller.ts`)

## Contract paths added
- /reports/designs
- /reports/designs/{id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- report designs (`apps/api/test/report-designs.test.ts`)
- saves a private design, shares it read only, and only the owner changes or hides it (`apps/api/test/report-designs.test.ts`)
- refuses an empty name, unknown options, an unknown report and a thirty-first design (`apps/api/test/report-designs.test.ts`)
- saves a design (display, period, calculated column, colour rule), lists it and opens it again (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021811_report_designs/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-designs.service.ts`
- `apps/api/src/reports/reports.controller.ts`
- `apps/web/src/api/reports.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ReportDesignsPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021811_report_designs.sql`
Tests:
- `apps/api/test/report-designs.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-rc-r3-designs.md`
- `docs/reference/relations-map.md`
