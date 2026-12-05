# Site-visit photo field (DAY1-39)

Status: draft PR. Migration 1991, mirror `db/sql/1991_site_visit_photos.sql`, contract 0.15.1991.

## What the owner asked
The site-visit register gets photo fields: configurable required/optional with a minimum count, feeding the Gallery (dashboard proposals row DAY1-39; on top of #492 and #530).

## Where site visits live
Site visits are the `exploratory_visit` kind of the Site Requests register (`permits_hse`, migration 0825). The kind is in the record data (`data->>'request_kind'`), not in `register_records.record_type`, so a placement `record_type` filter cannot scope a document type to visits; the scoping mechanism is a record condition rule (the shared rule language, ADR 0009 section 7), judged by the existing slot sync.

## Design (reuses, adds nothing structural)
One seeded document type `PHOTO_SITE_VISIT`, kind `photo`, placed on `permits_hse`, condition rule `{eq: [record.data.request_kind, exploratory_visit]}`:

- required/optional is the existing mandatory flag, minimum count is the existing `min_files`; both are edited in Settings > Documents > Document types (decision 32 pattern, migration 0470). Defaults: optional, minimum 1, images only (jpg, jpeg, png, webp, heic), 20 MB.
- the mandatory gate on record submit, the slots UI on the record drawer, and the Media gallery (kind `photo`) all pick the type up unchanged.
- an existing type is never touched; the seed is idempotent (`WHERE NOT EXISTS` on the code).
- `doc_snapshot_version(..., 'new_only', ...)`: records already in entry get the slot at their next sync, like 0470.

## Excluded
No new table, column, endpoint, permission or grant. No backfill of slots on existing records. The HSE photos type (`PHOTO_HSE`) on the same register stays as it is.

## Tests
`apps/api/test/photo-slots.test.ts` (DB, CI): the seeded type is active, optional, minimum 1, placed on `permits_hse` with no record type, and carries the exploratory-visit rule.
