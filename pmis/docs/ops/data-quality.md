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
  - `register_required_empty` (DI-8, 10210): current register records in an open state (`in_review`, `in_approval`, `approved`) with a required field missing, by the V4 submission rule (missing key or JSON null; an empty string counts as present). Rows carry the record, the register and the missing field codes only, never values, and link to the record. Global records (no region) are readable in every region scope. Generic over all registers, so the risk, benefit and contract registers are covered the moment their `register_fields` rows exist. The scan runs per register over the `(register_key, region_id, state)` index and the GIN `(data)` index, capped by `max_rows`.
  - `intake_waiting` (DI-8, 10210): one row per kind with names waiting in the data intake review queue: the pending and conflict counts and the age of the oldest waiting name. Rows link to the review queue filtered by that kind (`/admin/settings/data/mapping?kind=&status=pending`). The queue is global, so no region scope applies to this check.
  - `pmo_data_freshness` (DI-8, 10210): approved baselines older than 90 days, and sites whose latest approved baseline has no cost match or a match older than 30 days (the EVM data age, from `pmo_baseline_cost_matches` of bundle J-3, migration 9681). The rows come from `pmo_data_freshness_rows()`, which answers no rows until the PMO tables land. Baselines carry no region, so no region scope applies to this check. A baseline-age row has no site to link to yet: its link waits for the baseline page of bundle J-3.
- The three DI-8 checks are independent toggles inside the existing `data_quality.report` card, default OFF; an admin switches each on with the same change (reason, If-Match, audit) as today.
- Setting: `GET`/`PUT /settings/data-quality`, System Admin or an all-regions delegate of settings edit, a reason, a step-up and If-Match, one audit row `data_quality_update`.
- No new table, so nothing is added to the data reset plan. Nothing is public, no permission is widened, nothing is deleted or hidden.
