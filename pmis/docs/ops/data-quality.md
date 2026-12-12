# Data quality report

Settings > Data > Quality shows a read-only report of data that looks wrong and the setting that switches its checks on.

- The report writes nothing. It reads sites, tasks and document slots with the regions of the person (the `sites` view), and a region filter can narrow it further.
- Rows name the site and what is wrong. They never show the value of a field.
- Checks (each is switched on in the setting `data_quality.report`):
  - `site_required_empty`: active sites where a chosen site field is empty. The fields come from a closed list in the setting.
  - `dates_out_of_order`: tasks whose planned or actual start is after the planned or actual date.
  - `site_without_contractor`: active sites where no task has an external party (contractor or team).
  - `orphan_ids`: id columns that point to a record that no longer exists (constraint names and counts from `fk_orphan_report()`, see relations-map 4.5). System Admin or a settings viewer only.
  - `missing_photos`: slots whose type has `photo_rules.min_count` (D6) and fewer current image files than that minimum.
- Setting: `GET`/`PUT /settings/data-quality`, System Admin or an all-regions delegate of settings edit, a reason, a step-up and If-Match, one audit row `data_quality_update`.
- No new table, so nothing is added to the data reset plan. Nothing is public, no permission is widened, nothing is deleted or hidden.

## Automatic anomaly detection (C5-9, migration 10522)

- After the checks run, each computed check is scanned against its rolling baseline: the mean and the standard deviation of its daily snapshots
  (C5-8) over `baseline_days` (default 30), needing at least `min_history_days` (default 14) of history. The standard deviation is floored at 1,
  so a flat history still flags a real jump.
- Three kinds are covered: a jump in the count (`spike`, the latest count above the mean), a collapse of the count (`collapse`, below the mean),
  and a stop of the updates (`stalled`, the latest snapshot older than 2 days). A count is anomalous when it leaves the expected range
  (mean ± sensitivity × standard deviation); the sensitivity is `default_sensitivity` (default 2.5) unless the check has its own value in the
  setting. Severity is `critical` from twice the sensitivity, `warning` below that.
- The board marks the anomalous check with the kind, the expected range and the deviation (how many standard deviations the count is from the
  mean; a stalled check has no deviation). The anomaly list (`GET /reports/data-quality/anomalies`, a settings viewer only) shows the newest
  first with a count per status; an open anomaly is acknowledged from the board (`POST /reports/data-quality/anomalies/{id}/acknowledge`, a
  settings editor, step-up, audited `data_quality_anomaly_acknowledged`, idempotent).
- One open anomaly per check, scope, register and kind: a re-run refreshes it with the latest count and range, never doubles it. A new anomaly
  is written to the system log. When `notify` is on, the notice goes out once per anomaly through the unified notifications (in-app to System
  Admins, off by default), with a link to the board. `maintenance_until` mutes the notices during a known bulk import: the anomaly is recorded
  as muted, not sent. Checks are read-only reports, so a failed check never blocks a write.
- Before C5-8 lands there are no snapshots, so the scan answers nothing: the door returns null when the snapshots table does not exist yet, and
  the service only calls it when this setting is on. When C5-8 lands, the freshness check (`register_stale`) and the PMO scopes flow through the
  same scan.
- Setting: `GET`/`PUT /settings/data-quality/anomaly`, System Admin or an all-regions delegate of settings edit, a reason, a step-up and
  If-Match, one audit row `data_quality_anomaly_update`. One new table, `data_quality_anomalies` (RLS enabled, no policy, doors only).
  Anomalies are derived data: the next board run refreshes them, and acknowledging one only changes its status, never the snapshots.
