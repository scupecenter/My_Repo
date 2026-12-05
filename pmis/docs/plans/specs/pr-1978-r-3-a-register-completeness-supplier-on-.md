# R-3 A: register completeness (supplier on order, GECOL account, insurance expiry, incident authority fields, change impact)

Spec note for PR #1978, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R-3 A: register completeness (supplier on order, GECOL account, insurance expiry, incident authority fields, change impact)
- Base branch: `main`
- Size: 22 files changed, 701 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3670_r3a_register_completeness.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /procurement/supplier-options (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/procurement/supplier-options

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): supplier_hint_order
- ar (1): supplier_hint_order

## Tests added
- procurement supplier company (`apps/api/test/r3a-register-completeness.test.ts`)
- accepts an active company, refuses an unknown one and a non-id (`apps/api/test/r3a-register-completeness.test.ts`)
- lists the supplier options for a Procurement viewer (`apps/api/test/r3a-register-completeness.test.ts`)
- is required only while the Settings rule is on (`apps/api/test/r3a-register-completeness.test.ts`)
- invoice reads the supplier of its order (`apps/api/test/r3a-register-completeness.test.ts`)
- fills an empty supplier from the order and lets a typed supplier win (`apps/api/test/r3a-register-completeness.test.ts`)
- incident authority fields (`apps/api/test/r3a-register-completeness.test.ts`)
- needs reportable = yes for a notification date and refuses a date before the incident (`apps/api/test/r3a-register-completeness.test.ts`)
- declares the contractor link and asks for the answer only while the Settings rule is on (`apps/api/test/r3a-register-completeness.test.ts`)
- change impact (`apps/api/test/r3a-register-completeness.test.ts`)
- takes cost and whole days, and needs both only while the Settings rule is on (`apps/api/test/r3a-register-completeness.test.ts`)
- fields and Settings (`apps/api/test/r3a-register-completeness.test.ts`)
- lists the new fields, the three rules and the insurance expiry radar entry (off) (`apps/api/test/r3a-register-completeness.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3670_r3a_register_completeness/migration.sql`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registerRules.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/3670_r3a_register_completeness.sql`
Tests:
- `apps/api/test/global-setup.ts`
- `apps/api/test/helpers.ts`
- `apps/api/test/r3a-register-completeness.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-r3a-register-completeness.md`
