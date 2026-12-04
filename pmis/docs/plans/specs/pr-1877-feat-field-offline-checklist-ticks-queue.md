# feat(field): offline checklist ticks (queue kind 5)

Spec note for PR #1877, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(field): offline checklist ticks (queue kind 5)
- Base branch: `main`
- Size: 41 files changed, 1095 insertions(+), 105 deletions(-)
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
- fps.q_po_receipt_hint
- fps.q_po_receipt
- fps.q_comment_hint
- fps.q_comment
- fps.q_snag_status_hint
- fps.q_snag_status
- fps.q_checklist_hint
- fps.q_checklist_tick

## Strings added (key names)
- en (3): keyboard, not_found, ambiguous
- ar (3): keyboard, not_found, ambiguous

## Tests added
- a checklist tick in the Field queue (`apps/web/src/lib/fieldChecklist.test.ts`)
- patches the item with done and the action id as Idempotency-Key (`apps/web/src/lib/fieldChecklist.test.ts`)
- untick sends done false; a removed item (404) needs attention and changes nothing (`apps/web/src/lib/fieldChecklist.test.ts`)
- a task comment in the Field queue (`apps/web/src/lib/fieldComment.test.ts`)
- posts the comment to the task with the action id as Idempotency-Key (`apps/web/src/lib/fieldComment.test.ts`)
- a refused comment (403) needs attention with the server words and changes nothing (`apps/web/src/lib/fieldComment.test.ts`)
- an empty body is never sent (`apps/web/src/lib/fieldComment.test.ts`)
- equipment custody in the Field queue (`apps/web/src/lib/fieldCustody.test.ts`)
- check-out of a free item patches custodian, date (the day it was pressed) and status, with the record version and the action id (`apps/web/src/lib/fieldCustody.test.ts`)
- check-out of an item someone else now holds changes nothing and needs attention (`apps/web/src/lib/fieldCustody.test.ts`)
- already in the wanted state is done without a write (`apps/web/src/lib/fieldCustody.test.ts`)
- check-in clears the custody and sets the status back to in store; a refused write (412) needs attention (`apps/web/src/lib/fieldCustody.test.ts`)
- receiving against a purchase order in the Field queue (`apps/web/src/lib/fieldReceipt.test.ts`)
- posts one packing list with the order number, the day it was pressed, the lines and the action id as Idempotency-Key (`apps/web/src/lib/fieldReceipt.test.ts`)
- a refused post (422) needs attention with the server words and changes nothing (`apps/web/src/lib/fieldReceipt.test.ts`)
- a second receipt of the same order waits behind one that needs attention (`apps/web/src/lib/fieldReceipt.test.ts`)
- a snag fix submission with a note in the Field queue (`apps/web/src/lib/fieldSnagStatus.test.ts`)
- submits with the note, the read version and the action id (`apps/web/src/lib/fieldSnagStatus.test.ts`)
- shares the submit rules: already in review is done without a write, cancelled needs attention (`apps/web/src/lib/fieldSnagStatus.test.ts`)
- waits behind a queued photo of the same snag (`apps/web/src/lib/fieldSnagStatus.test.ts`)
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
- `apps/web/src/components/FieldChecklist.tsx`
- `apps/web/src/components/FieldEquipment.tsx`
- `apps/web/src/components/FieldReceipt.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldChecklist.ts`
- `apps/web/src/lib/fieldComment.ts`
- `apps/web/src/lib/fieldCustody.ts`
- `apps/web/src/lib/fieldReceipt.ts`
- `apps/web/src/lib/fieldSnagStatus.ts`
- `apps/web/src/lib/fieldSync.ts`
- `apps/web/src/lib/scanTarget.ts`
- `apps/web/src/lib/useKept.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1991_field_queue_kinds.sql`
Tests:
- `apps/web/src/lib/fieldChecklist.test.ts`
- `apps/web/src/lib/fieldComment.test.ts`
- `apps/web/src/lib/fieldCustody.test.ts`
- `apps/web/src/lib/fieldReceipt.test.ts`
- `apps/web/src/lib/fieldSnagStatus.test.ts`
- `apps/web/src/lib/scanTarget.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-field-queue-equipment.md`
- `docs/changelog-fragments/2026-12-01-scan-target.md`
- `docs/changelog-fragments/2026-12-02-field-queue-checklist.md`
- `docs/changelog-fragments/2026-12-02-field-queue-comment.md`
- `docs/changelog-fragments/2026-12-02-field-queue-receipt.md`
- `docs/changelog-fragments/2026-12-02-field-queue-snag-status.md`
- `docs/specs/field-offline-queue-checklist.md`
- `docs/specs/field-offline-queue-comment.md`
- `docs/specs/field-offline-queue-equipment.md`
- `docs/specs/field-offline-queue-receipt.md`
- `docs/specs/field-offline-queue-snag-status.md`
- `docs/specs/scan-target.md`
