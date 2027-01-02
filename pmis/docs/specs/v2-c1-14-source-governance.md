# C1-14 — Source index governance (migration 10321)

Combined proposal v2, wave 0. Depends on R1-2 (source index and library);
builds against its contract: a source is an active register with key
`src_<register_key>`; the index reads through the register list service with
the caller's own grants.

## Items covered

- Row counts, last update and data-quality status per data source.
- Certified reports (LookML-style approved reports).
- Lineage tracking (which register each column came from).

## Database (migration 10321)

- Settings key `reports.source_index` with guarded triggers, a strict write
  door (`admin_set_report_source_index`, System Admin + reason + If-Match +
  audit) and a lenient reader. Defaults: show row_count / last_updated /
  quality on, `stale_days` 30, `certification_duration_days` 180,
  `certification_review_warning_days` 14, `certifier_role`
  `reports_certifier`. The read door prefers
  `reports.config -> 'source_index'` when R1-2 lands.
- `report_source_stats` (cached metrics per source; RLS any signed-in
  user — counts are aggregates, not rows; per-source visibility stays with
  the R1-2 index, which passes its visible `keys`).
- `report_certifications` + `report_certification_log` (requested /
  certified / revoked / expired; 180-day term; review reminder once per
  term; full who/when/why log).
- `report_lineage_snapshots` (one snapshot per run).
- Doors: `report_source_index_json(keys)`,
  `report_source_stats_refresh_one` (approximate count from `reltuples`,
  last update from the register's `updated_at` when present;
  `count_available` false when no table matches the register key),
  `report_source_quality_set` (System Admin; critical suspends the
  certification of certified reports whose latest lineage snapshot uses the
  source — matched on the snapshot text — and notifies each owner with
  kind `report_source_critical`),
  `report_certification_request/grant/revoke/get` (grant/revoke need
  `reports.certify` or System Admin; a certified report cannot be
  re-requested),
  `report_certification_expire_check` (the daily job's pass: expire lapsed
  terms, remind owners once, kind `report_certification_expiring`),
  `report_lineage_snapshot_save/get` (get prunes to the visible sources).

## API (`pmis/apps/api/src/reports/report-source-governance.*`)

- `GET/PUT /reports/source-index/settings` (If-Match).
- `GET /reports/source-index?keys=…`, `POST /reports/source-index/:sourceKey/refresh`,
  `POST /reports/source-index/:sourceKey/quality`.
- `GET /reports/source-index/certifications/:reportKey`,
  `POST …/request|grant|revoke`, `POST /reports/source-index/certifications/expire-check`.
- `GET /reports/source-index/lineage/:reportKey?visible=…`,
  `POST /reports/source-index/lineage/:reportKey/snapshot` (builds the graph
  from the definition with the pure builder `report-lineage.build.ts` and
  stores it).
- Permissions: `reports.certify` added to the `reports` module in
  `permissions/catalogue.ts`. Notification kinds `report_source_critical`
  and `report_certification_expiring` added to `notifications.service.ts`
  KINDS.

## Web

- `src/api/reportSourceIndex.ts` (react-query hooks),
  `src/components/ReportSourceIndex.tsx` (source cards, certified badge,
  certification panel, lineage list) + test.

## Tests

- `pmis/apps/api/test/report-source-governance.test.ts`: pure lineage
  builder (graph shape, transform node, pruning, validation) + HTTP
  (settings defaults, index list, refresh of a real source + 404 on an
  unknown one, certification request → grant → re-request 409 → revoke with
  log order, lineage snapshot + pruning).

## Notes / integration points

- The R1-2 index owns per-source visibility (it passes `keys`); this PR
  never shows row data, only aggregates.
- Quality status is stored, not derived live: the quality report (0476)
  feeds it through `POST …/quality`; a future pass can wire the 0476 checks
  per source directly.
- The critical-source suspension matches reports through their latest
  lineage snapshot text; when the library (R1-2) lands, the same match can
  use the report-definition table instead.
- Data-reset KEEP registration for the four new tables rides with R1-1's
  reset-list update (same family as saved views).
- OpenAPI entries ride with the schema-regeneration PR (#3817, held last);
  the endpoint contract is this document.
