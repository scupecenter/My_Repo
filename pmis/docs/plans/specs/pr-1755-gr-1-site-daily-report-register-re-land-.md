# GR-1: Site Daily Report register (re-land of #978, migration 1770)

Spec note for PR #1755, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: GR-1: Site Daily Report register (re-land of #978, migration 1770)
- Base branch: `main`
- Size: 24 files changed, 313 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1770_site_daily_reports_register.sql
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
- en (1): site_daily_reports
- ar (1): site_daily_reports

## Tests added
- site_daily_reports register (`apps/api/test/site-daily-reports.test.ts`)
- is listed with two levels, its fields and the template (`apps/api/test/site-daily-reports.test.ts`)
- seeds no matrix holder and is a part of the data reset (`apps/api/test/site-daily-reports.test.ts`)
- runs entry to approval (`apps/api/test/site-daily-reports.test.ts`)
- refuses a caller without the module grant (`apps/api/test/site-daily-reports.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1770_site_daily_reports_register/migration.sql`
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/siteDataScreens.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/registersData.ts`
- `contracts/openapi.yaml`
- `db/sql/1770_site_daily_reports_register.sql`
Tests:
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/site-daily-reports.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/pages/registers.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-site_daily_reports_register.md`
- `docs/ops/site-daily-reports.md`
