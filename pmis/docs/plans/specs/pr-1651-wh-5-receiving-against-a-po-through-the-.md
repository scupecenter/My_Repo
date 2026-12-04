# WH-5: receiving against a PO through the Field offline queue (migration 1596)

Spec note for PR #1651, extracted from the diff against its base branch (`wh5-comments`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-5: receiving against a PO through the Field offline queue (migration 1596)
- Base branch: `wh5-comments`
- Size: 24 files changed, 470 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1596_field_receiving_outbox.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fps.receiving_outbox

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- receiving_outbox (WH-5): a boolean, off by default, saved on and back off; a text is refused (`apps/api/test/field-pwa.test.ts`)
- a PL receipt sent twice with the same Idempotency-Key writes one document; another body under the same key is refused (WH-5) (`apps/api/test/warehouse.test.ts`)
- FieldReceive (`apps/web/src/components/FieldReceive.test.tsx`)
- matches the code exactly, ignoring case, then by its start (`apps/web/src/components/FieldReceive.test.tsx`)
- needs an order and a quantity above zero; queues the lines with the order (`apps/web/src/components/FieldReceive.test.tsx`)
- speaks Arabic (`apps/web/src/components/FieldReceive.test.tsx`)
- field receiving outbox (`apps/web/src/lib/fieldReceiving.test.ts`)
- builds one group per order and rejects a payload without usable lines (`apps/web/src/lib/fieldReceiving.test.ts`)
- sends a pl document naming the order, without the labels, with the action id as Idempotency-Key (`apps/web/src/lib/fieldReceiving.test.ts`)
- a refused receipt needs attention with the server words and holds the later receipts of that order only (`apps/web/src/lib/fieldReceiving.test.ts`)
- Field mode receiving outbox (`apps/web/src/pages/fieldReceiving.test.tsx`)
- is off by default: no Receive tab (`apps/web/src/pages/fieldReceiving.test.tsx`)
- when on, a receipt is queued and posted as a pl document naming the order (`apps/web/src/pages/fieldReceiving.test.tsx`)
- the receiving queue switch is off by default and saves on (WH-5) (`apps/web/src/pages/settings/FieldPwaSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1596_field_receiving_outbox/migration.sql`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/web/src/api/fieldPwa.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/FieldReceive.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldReceiving.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1596_field_receiving_outbox.sql`
Tests:
- `apps/api/test/field-pwa.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/api/test/warehouse.test.ts`
- `apps/web/src/components/FieldReceive.test.tsx`
- `apps/web/src/lib/fieldReceiving.test.ts`
- `apps/web/src/pages/fieldReceiving.test.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-field-receiving-outbox.md`
- `docs/spec/field-outbox-generalised.md`
