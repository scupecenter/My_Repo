# FINAL-C5: offline register entry in Field mode (re-land of #1120)

Spec note for PR #1732, extracted from the diff against its base branch (`spec/field-forms-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-C5: offline register entry in Field mode (re-land of #1120)
- Base branch: `spec/field-forms-reland`
- Size: 29 files changed, 652 insertions(+), 162 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1767_field_registers.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fps.registers
- fps.registers_note
- fps.registers_none
- fps.reg_online_only
- common.save
- common.cancel
- settings.audited

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- field mode offers the registers chosen in Settings (${c.locale}, ${c.w}px) (`apps/web/e2e/field-registers.spec.ts`)
- offline register entry rules (`apps/web/src/pages/FieldRegisters.test.tsx`)
- a register with a required field that needs a live list is not offered offline (`apps/web/src/pages/FieldRegisters.test.tsx`)
- sends a new entry with the action id as Idempotency-Key, and a change with the version it was read at (`apps/web/src/pages/FieldRegisters.test.tsx`)
- a record someone else changed (412) needs attention, nothing is overwritten and nothing else of that record is sent (`apps/web/src/pages/FieldRegisters.test.tsx`)
- Field register panel (`apps/web/src/pages/FieldRegisters.test.tsx`)
- lists only the allowed, supported registers, validates and queues an entry; an entry can be changed (`apps/web/src/pages/FieldRegisters.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1767_field_registers/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/web/src/api/fieldRegisters.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/FieldRegistersPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldRegisters.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1767_field_registers.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/field-registers.spec.ts`
- `apps/web/src/pages/FieldRegisters.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-field-registers.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/customer/README.md`
- `docs/customer/field-register-entry.md`
- `docs/reference/relations-map.md`
