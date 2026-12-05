# BI feed: changed-since watermark and deletions (no tombstone table)

Companion to `docs/spec/bi-feed.md` (the feed stays read-only, off by default, gated, capped and audited exactly as there). This note is the contract of incremental reads.

## The watermark
- Every dataset run carries `as_of`: the moment the run was taken. It is the watermark.
- A caller passes the last watermark back as the `since` parameter of the next read: an ISO 8601 datetime with seconds and a zone, for example `2026-01-31T00:00:00Z`. Anything else is refused (JSON feed: 422; OData: 400 in the OData error shape).
- The JSON feed answers `watermark` (same value as `as_of`); the OData entity set answers the annotation `@gsdn.watermark` and keeps `since` across `@odata.nextLink` like `region_id`, `from` and `to`.
- The source decides what "changed" means over its own `updated_at` (the Report Center source, step 3). The feed only carries the parameter through; with no `since` the read is the full dataset as before.

## Deletions without a tombstone table
A read-only feed cannot show a row that is gone, so deletions travel on a separate, explicit channel:

- A source that can say what was deleted lists a companion dataset `<key>__deletes` next to `<key>`, with the columns `row_key` (the source's own stable key of the deleted row) and `deleted_at`.
- No new table: the companion dataset reads the stream the system already keeps (the audit/outbound stream of the underlying data, e.g. `record_deleted` events), under the caller's own rights and regions. It pages, caps, filters and audits like every other dataset, and it takes `since` the same way.
- A dataset whose source has no deletion signal simply has no companion; a full read then remains the only way to notice a deletion, which the dictionary entry of the dataset says (docs/spec/bi-metric-dictionary.md).

Known limit: the companion dataset is only as long-lived as the stream it reads. If that stream is ever pruned (audit retention is an open owner question, see the audit report), deletions older than the retention window fall out; a client that must never miss a deletion re-reads the full dataset inside the window.

## Owner question
Is the no-table story enough, or is a real tombstone table (a row per deletion, kept with its own retention) wanted? The table is a separate owner decision because it adds storage and a write path to a read-only feed; this design needs neither.
