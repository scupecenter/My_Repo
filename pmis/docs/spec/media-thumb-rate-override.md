# Media gallery: thumbnail rate override (AH-1)

Source: owner decision REVIEW-LEFT-23D / RULE-59 (keep the gallery piece of PR #421), rebuilt on main as one setting source.

## What exists (reused)
- System limit `media.thumbnails_per_minute` (ops limits, Settings > Security > Limits, default 120, 0 = no limit). Only making a thumbnail counts; a thumbnail already made is served first; refusal is 429 `rate_limited` with Retry-After and the syslog line `thumbnail_rate_limited`.
- The gallery settings `media.gallery` (Settings > Documents > Media, `admin_set_media_gallery`: reason, step-up, audit, version).

## What changes
- `media.gallery.thumbnails.rate_per_min`: whole number 0 to 2000, default 0. 0 = the system limit applies; 1 to 2000 replaces it for this gallery (the per-gallery override of the system limit).
- Migration 8073 replaces `media_gallery_normalize` (key whitelist, default, range check). Mirror `db/sql/8073_media_thumb_rate_override.sql`.
- API: zod accepts `rate_per_min` (optional on PUT, keeps 0); the service reads it before the system limit. Contract 0.15.8073.
- Web: one number field and a note in Settings > Documents > Media; EN and AR strings.

## Limits
- No new settings key, no second limiter, no route, no permission key. A stored value without the key reads as 0.

## Folded from PR #421 (gallery piece)
- Per-gallery rate field: normaliser, API schema, config, Media settings field, EN/AR strings, tests. Reworked as an override of the system limit instead of #421's separate limiter key.
- Already on main (not repeated): the per-person per-minute limit, count-on-make, 429 + Retry-After, syslog, the `auth` plumbing.
