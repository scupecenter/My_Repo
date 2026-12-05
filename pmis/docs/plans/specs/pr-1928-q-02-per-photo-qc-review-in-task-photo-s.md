# Q-02: per-photo QC review in task photo slots

Spec note for PR #1928, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Q-02: per-photo QC review in task photo slots
- Base branch: `main`
- Size: 27 files changed, 1106 insertions(+), 26 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2600_photo_qc.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /tasks/:id/slots/:slotId/photo-review (`apps/api/src/documents/documents.controller.ts`)
- GET /photo-qc/queue (`apps/api/src/documents/documents.controller.ts`)

## Contract paths added
- /tasks/{task_id}/slots/{slot_id}/photo-review
- /photo-qc/queue

## Schema models added
- none

## Settings keys referenced
- docs.lib.review_required
- docs.lib.review_required_note

## Strings added (key names)
- en (6): title, empty, reason, saved, review_required, review_required_note
- ar (6): title, empty, reason, saved, review_required, review_required_note

## Tests added
- per-photo QC review (`apps/api/test/photo-qc.test.ts`)
- holds the approval at the API and at the database until every photo is accepted (`apps/api/test/photo-qc.test.ts`)
- a rejection needs a reason, keeps the file as a version, reopens only that slot and notifies the uploader (`apps/api/test/photo-qc.test.ts`)
- the queue shows a slot only to the holder of its level inside its region (`apps/api/test/photo-qc.test.ts`)
- the switch off changes nothing: a plain photo type never blocks (`apps/api/test/photo-qc.test.ts`)
- PhotoReview (Q-02) (`apps/web/src/components/photoReview.test.tsx`)
- needs a reason for a rejection and sends one batch (`apps/web/src/components/photoReview.test.tsx`)
- shows no buttons to someone who cannot decide (`apps/web/src/components/photoReview.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2600_photo_qc/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/documents/documents.controller.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/documents/library.service.ts`
- `apps/api/src/notifications/notifications.service.ts`
- `apps/api/src/workflow/workflow.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/PhotoReview.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/PhotoQc.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `contracts/openapi.yaml`
- `db/sql/2600_photo_qc.sql`
Tests:
- `apps/api/test/photo-qc.test.ts`
- `apps/api/test/settings-screens-api.test.ts`
- `apps/web/src/components/photoReview.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-photo-qc-review.md`
- `docs/ops/photo-qc-review.md`
- `docs/spec/photo-qc-review.md`
