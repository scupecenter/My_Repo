# G-13: warranty starts on the PAC date (3610)

Spec note for PR #1971, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: G-13: warranty starts on the PAC date (3610)
- Base branch: `main`
- Size: 25 files changed, 1897 insertions(+), 184 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3610_warranty_pac_auto.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/warranty-pac-auto (`apps/api/src/dashboard/warranty-pac.controller.ts`)
- PUT /settings/warranty-pac-auto (`apps/api/src/dashboard/warranty-pac.controller.ts`)
- GET /warranty-dlp/pac-counters (`apps/api/src/dashboard/warranty-pac.controller.ts`)

## Contract paths added
- /settings/warranty-pac-auto
- /warranty-dlp/pac-counters

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (23): title, note, enabled, enabled_note, lead, pac, fac, readonly, confirm, site_title, start, end, months_one, months_other, days_left, status_active, status_expiring, status_expired, status_closed, status_no_months, src_pac, src_record, src_record_differs
- ar (23): title, note, enabled, enabled_note, lead, pac, fac, readonly, confirm, site_title, start, end, months_one, months_other, days_left, status_active, status_expiring, status_expired, status_closed, status_no_months, src_pac, src_record, src_record_differs

## Tests added
- warranty start on PAC (`apps/api/test/warranty-pac.test.ts`)
- is off by default with the default task map (`apps/api/test/warranty-pac.test.ts`)
- the writer validates the body (`apps/api/test/warranty-pac.test.ts`)
- derives nothing while off, and a switched-on reader returns a list (`apps/api/test/warranty-pac.test.ts`)
- pmis_app can run the reader and the writer (`apps/api/test/warranty-pac.test.ts`)
- warranty start on PAC (`apps/web/src/pages/settings/warrantyPac.test.tsx`)
- is off by default, with the default tasks, and derives nothing (`apps/web/src/pages/settings/warrantyPac.test.tsx`)
- needs a valid body, the version and a reason to save (`apps/web/src/pages/settings/warrantyPac.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3610_warranty_pac_auto/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/dashboard-alerts-strip.service.ts`
- `apps/api/src/dashboard/warranty-pac.controller.ts`
- `apps/api/src/dashboard/warranty-pac.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warrantyPac.ts`
- `apps/web/src/components/SiteWarranty.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/DashboardAlertsStrip.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WarrantyPacAuto.tsx`
- `contracts/openapi.yaml`
- `db/sql/3610_warranty_pac_auto.sql`
Tests:
- `apps/api/test/warranty-pac.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/warrantyPac.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-g13-warranty-pac-auto.md`
- `docs/ops/warranty-pac-auto.md`
- `docs/specs/g13-warranty-pac-auto.md`
