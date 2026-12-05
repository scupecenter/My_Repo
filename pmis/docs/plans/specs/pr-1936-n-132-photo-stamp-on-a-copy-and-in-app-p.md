# N-132: photo stamp on a copy and in-app photo camera (migration 2570)

Spec note for PR #1936, extracted from the diff against its base branch (`feat/q02-photo-qc`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-132: photo stamp on a copy and in-app photo camera (migration 2570)
- Base branch: `feat/q02-photo-qc`
- Size: 34 files changed, 1359 insertions(+), 26 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2570_photo_stamp.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings (`apps/api/src/media/photo-stamp.controller.ts`)
- PUT /settings (`apps/api/src/media/photo-stamp.controller.ts`)

## Contract paths added
- /media/stamp/settings

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (35): title, note, enabled, enabled_note, corner, corner_top_left, corner_top_right, corner_bottom_left, corner_bottom_right, radius, radius_note, outside, outside_warn, outside_block, lines, line_site_name, line_site_name_ar, line_site_code, line_coordinates, line_date_time, line_gps_accuracy, line_uploader, line_task, readonly, confirm
- ar (35): title, note, enabled, enabled_note, corner, corner_top_left, corner_top_right, corner_bottom_left, corner_bottom_right, radius, radius_note, outside, outside_warn, outside_block, lines, line_site_name, line_site_name_ar, line_site_code, line_coordinates, line_date_time, line_gps_accuracy, line_uploader, line_task, readonly, confirm

## Tests added
- photo stamp (`apps/api/test/photo-stamp.unit.test.ts`)
- prints the chosen lines in the chosen order and leaves out a line with no value (`apps/api/test/photo-stamp.unit.test.ts`)
- reads the time in Africa/Tripoli (`apps/api/test/photo-stamp.unit.test.ts`)
- puts the text in the chosen corner, transparent, with no background box (`apps/api/test/photo-stamp.unit.test.ts`)
- burns a copy that keeps the size and type, and refuses bytes that are not an image (`apps/api/test/photo-stamp.unit.test.ts`)
- photo stamp, Arabic site name (`apps/api/test/photo-stamp.unit.test.ts`)
- prints the Arabic site name as its own line and leaves it out when the site has none (`apps/api/test/photo-stamp.unit.test.ts`)
- draws Arabic letters (joined, with the bundled font) on the copy (`apps/api/test/photo-stamp.unit.test.ts`)
- Settings > Documents > Media photo stamp (`apps/web/src/pages/settings/PhotoStamp.test.tsx`)
- is off by default, saves a change with a reason, and stops at four lines (`apps/web/src/pages/settings/PhotoStamp.test.tsx`)
- is read only without the edit right (`apps/web/src/pages/settings/PhotoStamp.test.tsx`)
- device fix (`apps/web/src/pages/settings/PhotoStamp.test.tsx`)
- adds the camera fields only to a photo that the in-app camera took (`apps/web/src/pages/settings/PhotoStamp.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/assets/fonts/NotoSansArabic-Bold.ttf`
- `apps/api/assets/fonts/README.md`
- `apps/api/prisma/migrations/2570_photo_stamp/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/documents.controller.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/media/photo-stamp.controller.ts`
- `apps/api/src/media/photo-stamp.service.ts`
- `apps/api/src/media/photo-stamp.ts`
- `apps/api/src/qc/snags.service.ts`
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/media.ts`
- `apps/web/src/api/qc.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/PhotoCamera.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/deviceFix.ts`
- `apps/web/src/lib/fieldSync.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/PhotoStampSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2570_photo_stamp.sql`
Tests:
- `apps/api/test/photo-stamp.unit.test.ts`
- `apps/web/src/pages/documents.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/PhotoStamp.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-photo-stamp.md`
- `docs/ops/photo-stamp.md`
- `docs/spec/photo-stamp.md`
