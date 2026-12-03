# Plan: site-visit photo field (DAY1-39)

1. Grounding: site visits = `request_kind=exploratory_visit` in `permits_hse` (0825); photo fields = document types kind `photo` with placements (0470); scoping by kind needs a condition rule because the kind is in record data, not `record_type` (slot sync in `documents.service.ts` judges `record.data.*`).
2. Migration 1668 + byte-identical `db/sql` mirror: seed `PHOTO_SITE_VISIT` (idempotent, existing types untouched), defaults optional / min 1 / images / 20 MB.
3. Contract changelog entry 0.15.1668 (data only, no endpoint).
4. Test: extend `photo-slots.test.ts` (CI-only, no local Postgres).
5. Docs: spec, this plan, Arabic changelog fragment, HANDOVER row, relations-map line.
