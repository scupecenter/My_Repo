# ENG-21: one shared EXIF reader for every photo path

Spec note for PR #1939, extracted from the diff against its base branch (`build/n132-photo-stamp`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-21: one shared EXIF reader for every photo path
- Base branch: `build/n132-photo-stamp`
- Size: 25 files changed, 902 insertions(+), 256 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2950_exif_reader.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings (`apps/api/src/media/exif-reader.controller.ts`)
- PUT /settings (`apps/api/src/media/exif-reader.controller.ts`)

## Contract paths added
- /media/exif/settings

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (6): title, note, device_fix, device_fix_note, readonly, confirm
- ar (6): title, note, device_fix, device_fix_note, readonly, confirm

## Tests added
- readExif (shared EXIF reader) (`apps/api/test/exif-reader.test.ts`)
- gives the capture date, the point, the camera and the size from one read (`apps/api/test/exif-reader.test.ts`)
- reads DateTimeOriginal as a wall clock, and the views keep their old answers (`apps/api/test/exif-reader.test.ts`)
- answers empty for bytes that are not an image (`apps/api/test/exif-reader.test.ts`)
- Settings > Documents > Media EXIF reader (`apps/web/src/pages/settings/ExifReader.test.tsx`)
- is off by default and saves a change with a reason (`apps/web/src/pages/settings/ExifReader.test.tsx`)
- is read only without the edit right (`apps/web/src/pages/settings/ExifReader.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2950_exif_reader/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/documents/exif.ts`
- `apps/api/src/media/exif-reader.controller.ts`
- `apps/api/src/media/exif-reader.service.ts`
- `apps/api/src/media/exif-reader.ts`
- `apps/api/src/media/geo.service.ts`
- `apps/api/src/media/geo.ts`
- `apps/api/src/qc/snags.service.ts`
- `apps/web/src/api/media.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/ExifReaderSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2950_exif_reader.sql`
Tests:
- `apps/api/test/exif-reader.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ExifReader.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-exif-reader.md`
- `docs/spec/exif-reader.md`
