# Lock management (C4-3, contract 0.15.10442)

- Bulk lock/unlock from the central locks list: one reason, step-up and confirmation for up to
  100 records (setting `locks.bulk.max_records`). The action is atomic — either every record
  locks, or the whole action is refused with the per-record report — and every record gets one
  audit row linked by the same `bulk_action_id`.
- Lock statistics in the follow-up dashboard: open locks by kind, the oldest lock, the top
  lockers, the open column locks — with a count widget and a link to the central list.
- Stale review: the open locks older than the review age (`stale_review_days`, read from the
  lifecycle settings, 90 days), with a periodic alert to the System Admins.
- Export of the open locks (CSV/JSON) from the central list.
