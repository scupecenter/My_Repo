# feat: site cancellation follow-up - 1591 migration (partial Site-ID uniqueness, change-Site-ID door) + SC-1 API

Spec note for PR #1635, extracted from the diff against its base branch (`feat/site-cancel-flow`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: site cancellation follow-up - 1591 migration (partial Site-ID uniqueness, change-Site-ID door) + SC-1 API
- Base branch: `feat/site-cancel-flow`
- Size: 21 files changed, 845 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1591_site_code_change.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /:id/cancel-impact (`apps/api/src/sites/sites.controller.ts`)
- POST /:id/change-code (`apps/api/src/sites/sites.controller.ts`)

## Contract paths added
- /sites/{site_id}/cancel-impact
- /sites/{site_id}/change-code

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (8): duplicate_active_site, duplicate_active_site_at, title, open, new_code, apply, applied, note
- ar (8): duplicate_active_site, duplicate_active_site_at, title, open, new_code, apply, applied, note

## Tests added
- Change Site ID on the site page (`apps/web/src/pages/siteChangeCode.test.tsx`)
- is not offered without the right, also not to a System Admin (`apps/web/src/pages/siteChangeCode.test.tsx`)
- is not offered to a non-admin who holds the right (`apps/web/src/pages/siteChangeCode.test.tsx`)
- changes the Site ID with a reason and a step-up (`apps/web/src/pages/siteChangeCode.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1591_site_code_change/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/web/src/api/adminEdit.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SiteChangeCode.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/taskErrors.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.qc.ts`
- `apps/web/src/pages/Site.tsx`
- `contracts/openapi.yaml`
- `db/sql/1591_site_code_change.sql`
Tests:
- `apps/web/src/pages/siteChangeCode.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-site-cancel-flow.md`
