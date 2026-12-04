# feat(field): offline equipment check-out/in with scan (queue kind 1)

Spec note for PR #1857, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(field): offline equipment check-out/in with scan (queue kind 1)
- Base branch: `main`
- Size: 21 files changed, 496 insertions(+), 79 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1991_field_queue_kinds.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fps.q_equipment_custody_hint
- fps.q_equipment_custody

## Strings added (key names)
- en (3): keyboard, not_found, ambiguous
- ar (3): keyboard, not_found, ambiguous

## Tests added
- equipment custody in the Field queue (`apps/web/src/lib/fieldCustody.test.ts`)
- check-out of a free item patches custodian, date (the day it was pressed) and status, with the record version and the action id (`apps/web/src/lib/fieldCustody.test.ts`)
- check-out of an item someone else now holds changes nothing and needs attention (`apps/web/src/lib/fieldCustody.test.ts`)
- already in the wanted state is done without a write (`apps/web/src/lib/fieldCustody.test.ts`)
- check-in clears the custody and sets the status back to in store; a refused write (412) needs attention (`apps/web/src/lib/fieldCustody.test.ts`)
- scanTarget (`apps/web/src/lib/scanTarget.test.ts`)
- matches the exact code only: ANT-9 never lists ANT-900 (`apps/web/src/lib/scanTarget.test.ts`)
- reads a link or a kind:code label as the code, and an alias (serial) as a name of the record (`apps/web/src/lib/scanTarget.test.ts`)
- says ambiguous for two records with one code and none when empty or unknown, with the message key (`apps/web/src/lib/scanTarget.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1991_field_queue_kinds/migration.sql`
- `apps/web/src/api/fieldPwa.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/FieldEquipment.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldCustody.ts`
- `apps/web/src/lib/scanTarget.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1991_field_queue_kinds.sql`
Tests:
- `apps/web/src/lib/fieldCustody.test.ts`
- `apps/web/src/lib/scanTarget.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-field-queue-equipment.md`
- `docs/changelog-fragments/2026-12-01-scan-target.md`
- `docs/specs/field-offline-queue-equipment.md`
- `docs/specs/scan-target.md`
