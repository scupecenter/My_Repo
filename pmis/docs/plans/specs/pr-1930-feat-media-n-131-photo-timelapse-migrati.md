# feat(media): N-131 photo timelapse (migration 2550)

Spec note for PR #1930, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(media): N-131 photo timelapse (migration 2550)
- Base branch: `main`
- Size: 26 files changed, 1152 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2550_media_timelapse.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings (`apps/api/src/media/timelapse.controller.ts`)
- PUT /settings (`apps/api/src/media/timelapse.controller.ts`)
- GET / (`apps/api/src/media/timelapse.controller.ts`)

## Contract paths added
- /media/timelapse/settings
- /media/timelapse

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (38): tab_media, tab_timelapse, title, note, off, gallery_off, site, site_ph, from, to, pick_site, empty, play, pause, prev, next, scrub, strip, go_to, photos_in_group, compare_first, open_record, truncated, enabled, enabled_note
- ar (38): tab_media, tab_timelapse, title, note, off, gallery_off, site, site_ph, from, to, pick_site, empty, play, pause, prev, next, scrub, strip, go_to, photos_in_group, compare_first, open_record, truncated, enabled, enabled_note

## Tests added
- media timelapse setting (`apps/api/test/media-timelapse.test.ts`)
- is off by default with day grouping, 60 frames and 900 ms (`apps/api/test/media-timelapse.test.ts`)
- the writer (admin_set_media_timelapse) validates every field and needs an administrator (`apps/api/test/media-timelapse.test.ts`)
- timelapse grouping (`apps/api/test/media-timelapse.test.ts`)
- groups by day, by Monday of the week and by month (`apps/api/test/media-timelapse.test.ts`)
- thins frames evenly and always keeps the first and the last (`apps/api/test/media-timelapse.test.ts`)
- photo timelapse (`apps/web/src/pages/library/MediaTimelapse.test.tsx`)
- is off by default and says where to switch it on (`apps/web/src/pages/library/MediaTimelapse.test.tsx`)
- once on, plays through the frames of a site, jumps with the slider and opens the compare against the first frame (`apps/web/src/pages/library/MediaTimelapse.test.tsx`)
- the server refuses a bad value, a missing reason and a stale version (`apps/web/src/pages/library/MediaTimelapse.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2550_media_timelapse/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/media/timelapse.controller.ts`
- `apps/api/src/media/timelapse.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/media.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/library/LibraryTabs.tsx`
- `apps/web/src/pages/library/MediaTimelapse.tsx`
- `apps/web/src/pages/settings/MediaTimelapseSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2550_media_timelapse.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/media-timelapse.test.ts`
- `apps/web/src/pages/library/MediaTimelapse.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-photo-timelapse.md`
- `docs/customer/photo-timelapse.md`
- `docs/specs/n131-photo-timelapse.md`
