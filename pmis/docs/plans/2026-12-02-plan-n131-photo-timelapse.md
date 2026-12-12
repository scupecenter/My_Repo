# Plan: N-131 Photo timelapse

1. Migration 2550 + mirror: settings row (OFF), `media_timelapse_cfg`, `media_timelapse_state`, `admin_set_media_timelapse`, grants.
2. API: `TimelapseService` and `TimelapseController` in `apps/api/src/media/`, registered in `app.module.ts`. Frames come from `MediaService.list` (no second query path).
3. Contract: openapi 0.15.2550 (paths, schemas, version note), `schema.d.ts`.
4. Web: hooks in `api/media.ts`, page `pages/library/MediaTimelapse.tsx`, Library tab (shown while on), Settings card, EN/AR strings, mock handlers, real-API route lists.
5. Tests: API (setting, writer, grouping), web (off by default, play, slider, compare, server refusals).
6. Docs: spec, this plan, customer page, changelog fragment.

Review notes: run the db jobs before any merge (migration 2550 is new SQL). Check that the gallery thumbnails queue (2 at a time) is acceptable for a strip of up to 200 small thumbnails.
