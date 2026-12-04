# WH-5: comments through the Field offline queue (migration 1595)

Spec note for PR #1647, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-5: comments through the Field offline queue (migration 1595)
- Base branch: `main`
- Size: 23 files changed, 437 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1595_field_comments_outbox.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- fps.comments_outbox

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- POST /tasks/{id}/comments with Idempotency-Key (`apps/api/test/field-comments-outbox.test.ts`)
- a replay with the same key and body returns the first comment and writes one row (`apps/api/test/field-comments-outbox.test.ts`)
- the same key with another body is refused; no header writes a new comment each time (`apps/api/test/field-comments-outbox.test.ts`)
- comments_outbox (WH-5): a boolean, off by default, saved on and back off; a text is refused (`apps/api/test/field-pwa.test.ts`)
- FieldComment (`apps/web/src/components/FieldComment.test.tsx`)
- speaks English and Arabic (`apps/web/src/components/FieldComment.test.tsx`)
- opens, will not send an empty text, queues the trimmed text and closes (`apps/web/src/components/FieldComment.test.tsx`)
- keeps the text when the queue refuses it (`apps/web/src/components/FieldComment.test.tsx`)
- field comments outbox (`apps/web/src/lib/fieldComments.test.ts`)
- builds one group per task and keeps plain JSON (`apps/web/src/lib/fieldComments.test.ts`)
- sends the text to the task with the action id as Idempotency-Key, in the order written (`apps/web/src/lib/fieldComments.test.ts`)
- a refused comment needs attention with the server words and holds only the later comments of that task (`apps/web/src/lib/fieldComments.test.ts`)
- keeps the comment waiting when the network fails (`apps/web/src/lib/fieldComments.test.ts`)
- Field mode comments outbox (`apps/web/src/pages/fieldComments.test.tsx`)
- is off by default: no comment button on a task (`apps/web/src/pages/fieldComments.test.tsx`)
- when on, a comment is queued and posted with the action id as Idempotency-Key (`apps/web/src/pages/fieldComments.test.tsx`)
- the comments queue switch is off by default and saves on (WH-5) (`apps/web/src/pages/settings/FieldPwaSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1595_field_comments_outbox/migration.sql`
- `apps/web/src/api/fieldPwa.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/FieldComment.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldComments.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1595_field_comments_outbox.sql`
Tests:
- `apps/api/test/field-comments-outbox.test.ts`
- `apps/api/test/field-pwa.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/FieldComment.test.tsx`
- `apps/web/src/lib/fieldComments.test.ts`
- `apps/web/src/pages/fieldComments.test.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-field-comments-outbox.md`
- `docs/spec/field-outbox-generalised.md`
