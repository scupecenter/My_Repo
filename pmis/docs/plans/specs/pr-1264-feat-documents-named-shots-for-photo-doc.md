# feat(documents): named shots for photo documents, off by default (N-100 part 2)

Spec note for PR #1264, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(documents): named shots for photo documents, off by default (N-100 part 2)
- Base branch: `main`
- Size: 20 files changed, 384 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1611_doc_photo_shots.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- docs.lib.photo_shots
- docs.lib.photo_shots_ph
- docs.lib.shots_required
- docs.lib.shots_required_note

## Strings added (key names)
- en (7): shots_missing, shot_pick, shot_none, photo_shots, photo_shots_ph, shots_required, shots_required_note
- ar (7): shots_missing, shot_pick, shot_none, photo_shots, photo_shots_ph, shots_required, shots_required_note

## Tests added
- N-100 named shots (1611) (`apps/api/test/photo-missing.rules.test.ts`)
- reads the shot list and the flag only when well formed (`apps/api/test/photo-missing.rules.test.ts`)
- is off unless shots_required and a shot list: the count alone gates then (`apps/api/test/photo-missing.rules.test.ts`)
- names the shots no current tagged photo covers, and clears when each is tagged (`apps/api/test/photo-missing.rules.test.ts`)
- keeps the count minimum next to the shots when the type sets both (`apps/api/test/photo-missing.rules.test.ts`)
- does not gate on shots without blocks_send (`apps/api/test/photo-missing.rules.test.ts`)
- named shots on a photo slot (`apps/web/src/components/docslotsShots.test.tsx`)
- offers no shot pick when the type names none (`apps/web/src/components/docslotsShots.test.tsx`)
- lists the missing shots and uploads with the picked one (`apps/web/src/components/docslotsShots.test.tsx`)
- an untagged upload still works (`apps/web/src/components/docslotsShots.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1611_doc_photo_shots/migration.sql`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/documents/library.service.ts`
- `apps/api/src/documents/photo-missing.rules.ts`
- `apps/api/src/documents/photo-send-gate.ts`
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `contracts/openapi.yaml`
- `db/sql/1611_doc_photo_shots.sql`
Tests:
- `apps/api/test/photo-missing.rules.test.ts`
- `apps/web/src/components/docslotsShots.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-photo-shots.md`
- `docs/ops/blocking-photo-minimum.md`
- `docs/ops/data-quality.md`
- `docs/specs/n100-photo-shots.md`
