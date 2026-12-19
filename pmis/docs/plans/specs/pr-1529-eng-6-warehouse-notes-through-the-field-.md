# ENG-6: warehouse notes through the Field offline queue

Spec note for PR #1529, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-6: warehouse notes through the Field offline queue
- Base branch: `main`
- Size: 24 files changed, 461 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1448_field_warehouse_outbox.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fps.warehouse_outbox

## Strings added (key names)
- en (19): tab, title, note, type, type_te_dn, type_cw_dn, type_te_rn, type_cw_rn, site, pick_site, code, add, no_item, no_lines, qty, remove, reason, save, k_note
- ar (19): tab, title, note, type, type_te_dn, type_cw_dn, type_te_rn, type_cw_rn, site, pick_site, code, add, no_item, no_lines, qty, remove, reason, save, k_note

## Tests added
- matchItem (`apps/web/src/components/FieldStock.test.tsx`)
- matches the code exactly, then ignoring case, then by its start (`apps/web/src/components/FieldStock.test.tsx`)
- FieldStock (`apps/web/src/components/FieldStock.test.tsx`)
- builds a note from typed codes and hands it to the queue; an unknown code is said, not added (`apps/web/src/components/FieldStock.test.tsx`)
- sends a warehouse note once, as its own group, and a refused note does not hold a snag action (ENG-6) (`apps/web/src/lib/fieldSync.test.ts`)
- field outbox, other kinds (WH-5) (`apps/web/src/lib/fieldSync.test.ts`)
- orders and blocks by group, not by snag (`apps/web/src/lib/fieldSync.test.ts`)
- sends a registered kind through its sender and refuses an unknown one for the person to decide (`apps/web/src/lib/fieldSync.test.ts`)
- warehouse note on the generalised queue (`apps/web/src/lib/fieldWhMovement.test.ts`)
- posts the movement with the action id as Idempotency-Key; a refusal needs attention (`apps/web/src/lib/fieldWhMovement.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/1448_field_warehouse_outbox/migration.sql`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/web/src/api/fieldPwa.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/FieldStock.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldOutbox.ts`
- `apps/web/src/lib/fieldSync.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1448_field_warehouse_outbox.sql`
Tests:
- `apps/api/test/field-pwa.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/FieldStock.test.tsx`
- `apps/web/src/lib/fieldSync.test.ts`
- `apps/web/src/lib/fieldWhMovement.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-field-warehouse-outbox.md`
- `docs/customer/field-mode-offline-queue.md`
- `docs/ops/field-warehouse-outbox.md`
