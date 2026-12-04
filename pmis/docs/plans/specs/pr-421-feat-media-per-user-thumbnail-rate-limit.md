# feat(media): per-user thumbnail rate limit in Settings > Documents > Media (SEC-2; 0.15.398, 0440)

Spec note for PR #421, written in the verification pass from the diff against its base branch (feat/media-gallery-web). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(media): per-user thumbnail rate limit in Settings > Documents > Media (SEC-2; 0.15.398, 0440)
- Base branch: `feat/media-gallery-web`
- Migration: 0470_media_thumb_rate 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/media/media.controller.ts`
- `apps/api/src/media/media.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/library/Media.test.tsx`
- `apps/web/src/pages/settings/MediaSettings.tsx`
## Tests
- `apps/api/test/media-gallery.test.ts`
- `apps/web/src/pages/library/Media.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-media-thumbnail-rate.md`
