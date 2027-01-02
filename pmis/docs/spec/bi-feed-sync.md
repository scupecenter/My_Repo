# BI feed: changed-since watermark and deletions (tombstones)

Companion to `docs/spec/bi-feed.md` (the feed stays read-only, off by default, gated, capped and audited exactly as there). This note is the contract of incremental reads.

## The watermark
- Every dataset run carries `as_of`: the moment the run was taken. It is the watermark.
- A caller passes the last watermark back as the `since` parameter of the next read: an ISO 8601 datetime with seconds and a zone, for example `2026-01-31T00:00:00Z`. Anything else is refused (JSON feed: 422; OData: 400 in the OData error shape).
- The JSON feed answers `watermark` (same value as `as_of`); the OData entity set answers the annotation `@sham.watermark` and keeps `since` across `@odata.nextLink` like `region_id`, `from` and `to`.
- The source decides what "changed" means over its own `updated_at` (the Report Center source, step 3). The feed only carries the parameter through; with no `since` the read is the full dataset as before.

## Deletions: the tombstone table (migration 1842)
A read-only feed cannot show a row that is gone, so deletions live in a small generic tombstone table, `bi_tombstones`:

- One row per deleted thing: `dataset` (the dataset key), `row_key` (the source's own stable key of the deleted row), `region_id` or `is_global`, and `deleted_at`. Unique per `(dataset, row_key)`; a re-delete only freshens `deleted_at`.
- Region RLS, the same predicates as the rest of the system: a reader sees the tombstones of its own regions plus the global ones, never another region's — deletions leak no more than rows do.
- A source records a deletion through `bi_tombstone_record(key, row_key, region_id?)` (safe to call inside a data change: beyond a malformed key it never raises into the caller).
- A source that can say what was deleted lists a companion dataset `<key>__deletes` next to `<key>`, with the columns `row_key` and `deleted_at`, read through `bi_tombstones_read(key, since?)` — SECURITY INVOKER on purpose, so the caller's region RLS applies. It pages, caps, filters and audits like every other dataset, and it takes `since` the same way.
- A dataset whose source has no deletion signal has no companion; its dictionary entry's `deletes` flag says false (docs/spec/bi-metric-dictionary.md).

The tombstones are kept until the source's own housekeeping removes them; a deletion older than what is kept reaches a client only through a full read, which the dictionary entry's flag makes visible.

## Production wiring (migration 202701021345)
- The PMO source lists `pmo_portfolio__deletes` next to `pmo_portfolio` (columns `row_key` = the deleted site id the feed serves, `deleted_at`), so the dictionary entry of `pmo_portfolio` answers `deletes: true`; `pmo_metrics` and `pmo_report_runs` have no deletion signal and answer false. The companion pages, caps, filters and audits like every dataset, over JSON and OData alike, and takes `since` the same way.
- A delete trigger on `sites` records the tombstone with the site's region while recording is enabled; it never raises into the deleting transaction. Other sources record through `bi_tombstone_record` as the signed `bi_feed` job.
- Setting `integrations.bi_tombstones` = `{enabled: true, retention_days: 0}` (Settings > Data > BI feed, System Admin, reason, If-Match, step-up, audit `bi_tombstones_update`): recording is on by default so deletions are known before the feed is switched on; `retention_days` 0 keeps tombstones forever, a positive value lets the daily `bi_tombstones` job purge older rows (`bi_tombstones_purge`, signed job only).
- `GET /settings/bi-tombstones/list` is the admin view (newest first, per-dataset counts, caller region RLS). Its `ai_advisory` appears only for a caller holding `ai.view` and is advisory only: `can_execute: false`, a human decides (HITL).
