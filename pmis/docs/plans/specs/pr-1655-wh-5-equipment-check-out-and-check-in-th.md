# WH-5: equipment check-out and check-in through the Field offline queue (migration 1597)

Spec note for PR #1655, extracted from the diff against its base branch (`wh5-receiving`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-5: equipment check-out and check-in through the Field offline queue (migration 1597)
- Base branch: `wh5-receiving`
- Size: 23 files changed, 513 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1597_field_equipment_outbox.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fps.equipment_outbox

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- equipment_outbox (WH-5): a boolean, off by default, saved on and back off; a text is refused (`apps/api/test/field-pwa.test.ts`)
- custody change of an approved item: new version, edit, submit; a check-in clears the custodian (`apps/api/test/tools-equipment.test.ts`)
- FieldEquipment (`apps/web/src/components/FieldEquipment.test.tsx`)
- finds by equipment number or serial number, exact first, then by start (`apps/web/src/components/FieldEquipment.test.tsx`)
- finds an item, says who holds it, and queues a check-out then a check-in (`apps/web/src/components/FieldEquipment.test.tsx`)
- speaks Arabic and says when the device has no equipment (`apps/web/src/components/FieldEquipment.test.tsx`)
- field equipment outbox (`apps/web/src/lib/fieldEquipment.test.ts`)
- builds one group per item and the data a check-out or check-in must write (`apps/web/src/lib/fieldEquipment.test.ts`)
- an approved item gets a new version, the edit and the submit, in that order (`apps/web/src/lib/fieldEquipment.test.ts`)
- a replay after a lost answer writes nothing twice: an item already in the wanted state and submitted is done (`apps/web/src/lib/fieldEquipment.test.ts`)
- an item left in entry after the edit (the submit was lost) is only submitted (`apps/web/src/lib/fieldEquipment.test.ts`)
- a change already waiting for approval needs attention; a refusal holds the later changes of that item only (`apps/web/src/lib/fieldEquipment.test.ts`)
- keeps the action waiting when the network fails (`apps/web/src/lib/fieldEquipment.test.ts`)
- Field mode equipment outbox (`apps/web/src/pages/fieldEquipment.test.tsx`)
- is off by default: no Equipment tab (`apps/web/src/pages/fieldEquipment.test.tsx`)
- when on, a check-out found by number is queued and sent through the register endpoints (`apps/web/src/pages/fieldEquipment.test.tsx`)
- the equipment queue switch is off by default and saves on (WH-5) (`apps/web/src/pages/settings/FieldPwaSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1597_field_equipment_outbox/migration.sql`
- `apps/web/src/api/fieldPwa.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/FieldEquipment.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldEquipment.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1597_field_equipment_outbox.sql`
Tests:
- `apps/api/test/field-pwa.test.ts`
- `apps/api/test/tools-equipment.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/FieldEquipment.test.tsx`
- `apps/web/src/lib/fieldEquipment.test.ts`
- `apps/web/src/pages/fieldEquipment.test.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-field-equipment-outbox.md`
- `docs/spec/field-outbox-generalised.md`
