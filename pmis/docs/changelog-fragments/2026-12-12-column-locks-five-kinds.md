# Column locks for the five record kinds (C4-1, contract 0.15.10440)

- Column locks now cover the five record kinds site, company, task, snag and document, on the
  existing `entity_column_locks` store (0565): one open lock per (kind, column), with the same
  administer right, reason, step-up and audit as the Warehouse and Daily Plan column locks.
- Column locks of a kind are off until enabled for that kind in the record-locks settings
  (`locks.column_locks.enabled_by_kind`, off by default, System Admin only, reason + If-Match).
- `GET /entity-locks/{kind}/{id}/lock` returns the lock state of one record: its record lock
  plus its open column locks. A locked column shows its badge with the reason on the record page.
