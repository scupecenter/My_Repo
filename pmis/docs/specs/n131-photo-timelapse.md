# N-131 Photo timelapse

Status: draft. Contract 0.15.2550, migration 2550 (mirror `db/sql/2550_media_timelapse.sql`).

## What
A screen that shows the photos of one site in the order they were taken, one frame per day, week or month, with play, a slider, a strip of frames and a before/after compare against the first frame. For review and for client reports.

## Reuse (nothing duplicated)
- The photos are the Media gallery's own items (`MediaService.list`): document photos and QC snag photos, the same visibility rules, filters, thumbnails and geotag date. No table, no stored copy.
- The before/after compare is the gallery's `MediaCompare`.
- The setting follows the media geotag sibling (state function, `admin_set_*` writer, If-Match, reason, step-up, audit).

## Settings (Settings > Documents > Media, third card)
`media.timelapse`: `enabled` (OFF by default), `group_by` (day, week, month; day), `max_frames` (10..200; 60), `include_snag_photos` (true), `frame_ms` (300..5000; 900).

## API
- `GET /media/timelapse?site_id=&uploaded_from=&uploaded_to=`: frames oldest first. `enabled: false` and no frames while the setting or the gallery is off. Frame time is the file's own date, else the upload time. One frame per group (the last photo), `count` = photos in the group. At most `max_frames` (first and last kept). Looks at the newest 3000 photos of the site, `truncated` says when frames were left out.
- `GET`/`PUT /media/timelapse/settings`.

## UI
Library > Timelapse tab (only while the setting is on). Site search, date range, large frame, play/pause, previous/next, slider, thumbnail strip, "compare with the first frame", link to the site. Touch targets 44 px, strip scrolls sideways, the slider box is left-to-right in Arabic too. EN and AR strings.

## Objects for owner review (listed in the PR body)
- New settings row `media.timelapse` (seeded OFF).
- New functions `media_timelapse_cfg()` (no app grant), `media_timelapse_state()` and `admin_set_media_timelapse(jsonb,text,integer)` (EXECUTE to `pmis_app`, the `admin_set_*` convention).
- No new table, policy, role or permission key. Visibility is exactly the gallery's.

## Out of scope
Exporting the frames as a video or a PDF: the gallery's export of a selection already produces a zip with an index. A report layout is a separate item.

## Tests
`apps/api/test/media-timelapse.test.ts` (default off, writer validation, grouping helpers), `apps/web/src/pages/library/MediaTimelapse.test.tsx`. Nothing was run in the build sandbox; CI is the gate.
