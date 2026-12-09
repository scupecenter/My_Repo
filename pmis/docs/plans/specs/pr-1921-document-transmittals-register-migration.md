# Document Transmittals register (migration 2350), off by default

Spec note for PR #1921, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Document Transmittals register (migration 2350), off by default
- Base branch: `main`
- Size: 24 files changed, 441 insertions(+), 77 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2350_transmittals_register.sql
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
- en (1): transmittals
- ar (1): transmittals

## Tests added
- transmittals register (`apps/api/test/transmittals.test.ts`)
- is off by default and absent from the register list until it is switched on (`apps/api/test/transmittals.test.ts`)
- has its template, lists, declared links, no seeded radar entry (the radar accepts only enabled registers), no matrix holder and a data-reset part (`apps/api/test/transmittals.test.ts`)
- runs entry to approval once switched on (`apps/api/test/transmittals.test.ts`)
- numbers each new transmittal TR-<year>-nnnn from the start and refuses a typed number (`apps/api/test/transmittals.test.ts`)
- refuses a caller without the module grant (`apps/api/test/transmittals.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2350_transmittals_register/migration.sql`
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
- `db/sql/2350_transmittals_register.sql`
Tests:
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/transmittals.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-transmittals-register.md`
- `docs/ops/transmittals.md`
- `docs/reference/relations-map.md`
- `docs/spec/transmittals.md`
