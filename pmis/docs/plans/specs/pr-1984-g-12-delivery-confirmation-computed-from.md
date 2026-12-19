# G-12: delivery confirmation computed from posted DN movements

Spec note for PR #1984, extracted from the diff against its base branch (`build/wh-b2-reconciliation`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: G-12: delivery confirmation computed from posted DN movements
- Base branch: `build/wh-b2-reconciliation`
- Size: 19 files changed, 727 insertions(+), 209 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3360_delivery_computed.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /sites/:site_id/delivery (`apps/api/src/warehouse/mat-recon.controller.ts`)

## Contract paths added
- /warehouse/reconciliation/sites/{site_id}/delivery

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (6): title, note, delivered, dn_count, dn_last, dn_refs
- ar (6): title, note, delivered, dn_count, dn_last, dn_refs

## Tests added
- delivery confirmation computed (G-12) (`apps/api/test/mat-delivery.test.ts`)
- has the function and the guarded setting it rides (`apps/api/test/mat-delivery.test.ts`)
- refuses an anonymous call (no signed-in actor) (`apps/api/test/mat-delivery.test.ts`)
- MatDeliveryPanel (`apps/web/src/components/MatDeliveryPanel.test.tsx`)
- shows the computed delivery per item with the DN documents (`apps/web/src/components/MatDeliveryPanel.test.tsx`)
- shows nothing when the computation is off (`apps/web/src/components/MatDeliveryPanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3360_delivery_computed/migration.sql`
- `apps/api/src/warehouse/mat-recon.controller.ts`
- `apps/api/src/warehouse/mat-recon.service.ts`
- `apps/web/src/api/matRecon.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/MatDeliveryPanel.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/3360_delivery_computed.sql`
Tests:
- `apps/api/test/mat-delivery.test.ts`
- `apps/web/src/components/MatDeliveryPanel.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/g12-delivery-confirmation-computed.md`
- `docs/specs/g12-delivery-confirmation-computed.md`
