# Data quality report

Settings > Data > Quality shows a read-only report of data that looks wrong and the setting that switches its checks on.

- The report reads sites, tasks and document slots with the regions of the person (the `sites` view), and a region filter can narrow it further.
- Rows name the site and what is wrong. They never show the value of a field.
- Checks (each is switched on in the setting `data_quality.report`):
  - `site_required_empty`: active sites where a chosen site field is empty. The fields come from a closed list in the setting.
  - `dates_out_of_order`: tasks whose planned or actual start is after the planned or actual date.
  - `site_without_contractor`: active sites where no task has an external party (contractor or team).
  - `orphan_ids`: id columns that point to a record that no longer exists (constraint names and counts from `fk_orphan_report()`, see relations-map 4.5). System Admin or a settings viewer only.
  - `missing_photos`: slots whose type has `photo_rules.min_count` (D6) and fewer current image files than that minimum.
  - `register_required_empty` (DI-8, 10210): current register records in an open state (`in_review`, `in_approval`, `approved`) with a required field missing, by the V4 submission rule (missing key or JSON null; an empty string counts as present). Rows carry the record, the register and the missing field codes only, never values, and link to the record. Global records (no region) are readable in every region scope. Generic over all registers, so the risk, benefit and contract registers are covered the moment their `register_fields` rows exist. The scan runs per register over the `(register_key, region_id, state)` index and the GIN `(data)` index, capped by `max_rows`.
  - `intake_waiting` (DI-8, 10210): one row per kind with names waiting in the data intake review queue: the pending and conflict counts and the age of the oldest waiting name. Rows link to the review queue filtered by that kind (`/admin/settings/data/mapping?kind=&status=pending`). The queue is global, so no region scope applies to this check.
  - `pmo_data_freshness` (DI-8, 10210): approved baselines older than 90 days, and sites whose latest approved baseline has no cost match or a match older than 30 days (the EVM data age, from `pmo_baseline_cost_matches` of bundle J-3, migration 9681). The rows come from `pmo_data_freshness_rows()`, which answers no rows until the PMO tables land. Baselines carry no region, so no region scope applies to this check. A baseline-age row has no site to link to yet: its link waits for the baseline page of bundle J-3.
- The three DI-8 checks are independent toggles inside the existing `data_quality.report` card, default OFF; an admin switches each on with the same change (reason, If-Match, audit) as today.
- Setting: `GET`/`PUT /settings/data-quality`, System Admin or an all-regions delegate of settings edit, a reason, a step-up and If-Match, one audit row `data_quality_update`.
- No new table, so nothing is added to the data reset plan. Nothing is public, no permission is widened, nothing is deleted or hidden.

## Trends, thresholds and freshness (C5-8, migration 10521)

- After each board run the service writes one idempotent snapshot row per check per day (and one per register for the freshness check) and evaluates
  the thresholds. That is the only write the report makes, and only when the caller sees all regions and asks for no single region: a region-scoped caller (or a
  one-region filter) still sees live counts, but a partial count never becomes a global snapshot or alert, and the
  all-regions trend series is not shown to a region-scoped caller.
- Freshness check `register_stale`: current register records whose `updated_at` is older than X days, X per register from the setting
  `data_quality.trends` (default 30). Same report gate and region scope. Each row shows the register, the record and the age in days
  (`age_days`, the oldest record age) and links to `/registers/:key/records/:id`. One index on `(register_key, updated_at) WHERE is_current`
  keeps the scan bounded.
- Thresholds: an admin sets one threshold per check in `data_quality.trends` (empty means no alert). Warning at `threshold_warn_pct`% of the
  threshold (default 80), critical at the breach; at most one alert row per check, scope and register per severity per day. When
  `threshold_notify` is on, the breach is notified once per alert row through the unified notifications (in-app to System Admins, off by
  default), with a link to the board. A change to a threshold is audited (reason + If-Match). `maintenance_mute_until` mutes the notices
  during a known bulk import: the alert is recorded, marked muted, and not sent. The periodic summary (daily or weekly) follows
  `summary_frequency`.
- Snapshots: `GET /reports/data-quality/trend` returns the daily series of one check (oldest first, with the day-over-day delta of the last two
  days; at most 400 days); `GET /reports/data-quality/trend.csv` is the same series as `check,date,count` rows. The board shows a sparkline
  and the change since yesterday per check. Retention is `snapshot_retention_days` (default 365); snapshots older than 90 days are rolled up
  to one row per check, scope and register per ISO week (the latest day), and anything older than the retention is deleted, by
  `POST /reports/data-quality/snapshots/prune` (a System Admin or an all-regions delegate of settings edit, with a step-up).
- PMO: the registers listed in `pmo_register_keys` have their freshness tracked with scope `pmo` and are shown in the PMO section of the
  board; the trend API filters by `register_key` for the per-register breakdown. The PMO checks of M5-5 (required-empty in risk/benefit/
  contract registers, the stuck request queue, PMO freshness) are not on main yet: until they land, the PMO trend covers the freshness of
  the configured PMO registers, and the same snapshot mechanism will carry their counts when they arrive.
- Setting: `GET`/`PUT /settings/data-quality/trends`, System Admin or an all-regions delegate of settings edit, a reason, a step-up and
  If-Match, one audit row `data_quality_trends_update`. Two new tables, `data_quality_snapshots` and `data_quality_alerts` (RLS enabled, no
  policy, doors only). Snapshots are derived data: the next board run rebuilds them, and the prune endpoint deletes what is past the retention.
