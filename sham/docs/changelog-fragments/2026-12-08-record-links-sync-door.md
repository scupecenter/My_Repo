## fix: record_links_sync is split into a job-gated door and a worker

### Changed
- DB only (migration 9472). `record_links_sync(text, uuid)` is now a door that only the signed job context `record_links_sync` may call; the body moved to `record_links_sync_worker`, which the two record triggers call. No change for a record save. No grant to `pmis_app`.
