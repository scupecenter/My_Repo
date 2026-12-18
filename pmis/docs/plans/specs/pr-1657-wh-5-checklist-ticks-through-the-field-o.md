# WH-5: checklist ticks through the Field offline queue

Spec note for PR #1657, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-5: checklist ticks through the Field offline queue
- Base branch: `main`
- Size: 22 files changed, 412 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1605_field_checklist_outbox.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fps.checklist_outbox

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- checklist_outbox (WH-5): a boolean, off by default, saved on and back off; a text is refused (`apps/api/test/field-pwa.test.ts`)
- FieldChecklist (`apps/web/src/components/FieldChecklist.test.tsx`)
- speaks English and Arabic (`apps/web/src/components/FieldChecklist.test.tsx`)
- a click asks to queue the new state; a waiting tick shows its state and a waiting mark (`apps/web/src/components/FieldChecklist.test.tsx`)
- is read only when the person cannot edit the checklist (`apps/web/src/components/FieldChecklist.test.tsx`)
- field checklist outbox (`apps/web/src/lib/fieldChecklist.test.ts`)
- builds one group per task and keeps plain JSON (`apps/web/src/lib/fieldChecklist.test.ts`)
- the last waiting tick of an item wins, and sent ticks no longer count (`apps/web/src/lib/fieldChecklist.test.ts`)
- sends each tick to its item in the order made (`apps/web/src/lib/fieldChecklist.test.ts`)
- a refused tick needs attention with the server words and holds only the later ticks of that task (`apps/web/src/lib/fieldChecklist.test.ts`)
- keeps the tick waiting when the network fails (`apps/web/src/lib/fieldChecklist.test.ts`)
- Field mode checklist outbox (`apps/web/src/pages/fieldChecklist.test.tsx`)
- is off by default: no checklist button on a task (`apps/web/src/pages/fieldChecklist.test.tsx`)
- when on, a tick is queued and sent to the item with PATCH {done: true} (`apps/web/src/pages/fieldChecklist.test.tsx`)
- the checklist queue switch is off by default and saves on (WH-5) (`apps/web/src/pages/settings/FieldPwaSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1605_field_checklist_outbox/migration.sql`
- `apps/web/src/api/fieldPwa.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/FieldChecklist.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldChecklist.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1605_field_checklist_outbox.sql`
Tests:
- `apps/api/test/field-pwa.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/FieldChecklist.test.tsx`
- `apps/web/src/lib/fieldChecklist.test.ts`
- `apps/web/src/pages/fieldChecklist.test.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-field-checklist-outbox.md`
- `docs/spec/field-outbox-generalised.md`
