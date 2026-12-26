# O&M KPI report (pack 6/8, migration 999725)

One ready report inside the Report Center — key `om_kpi`, group
Operations and maintenance, source `om_kpi`. No parallel dashboard and no
second metrics engine: a run reads `om_kpi_json(region, from, to)`, the
single computation door, like `pmo_metrics` reads `pmo_metric_value`.

## Sources

Three door tables shared with the operations carrier (999724, #4463):
the base definitions are identical `CREATE TABLE IF NOT EXISTS` in both
carriers and every extra column is `ADD COLUMN IF NOT EXISTS`, so either
lands first on a fresh database with one union schema. Written through
the ONE ingest door `om_kpi_ingest` (kind noc/ticket/oncall, upsert by
`source_ref`, refused while `om.metrics` is OFF) and read by
`om_kpi_json` under the caller's region scope; an empty region scope is
closed, never all regions. All figures come from the one engine
`om_metrics_engine`; DLP has one source, DLP-flagged `om_tickets`. RLS is enabled and forced
with a `pmis_definer` policy only; the application role has no grant, so
a direct read is refused. Telemetry display rows read the one
`om_telemetry_readings` table (999751) when present.

| Table | One row per | Ingest door |
| --- | --- | --- |
| `om_noc_events` | NOC outage/alarm episode | `om_kpi_ingest` kind `noc` |
| `om_tickets` | O&M ticket (`dlp = true` = defects-liability ticket) | `om_kpi_ingest` kind `ticket` |
| `om_oncall_shifts` | On-call shift + acknowledgement | `om_kpi_ingest` kind `oncall` |

## Approved formulas

Period is `[from, to + 1 day)`; downtime and shift coverage are clipped to
the period; only approved maintenance (planned AND approved) is excluded
from downtime — planned work without an approval still counts; documented
paused minutes are excluded from downtime, MTTR, SLA clocks and DLP age;
cancelled tickets never
enter SLA. **Every ratio/average is NULL when its denominator N = 0** —
never 0, never 100. Counts (the N itself, DLP bucket sizes) stay counts.

| Metric | Formula | N |
| --- | --- | --- |
| `uptime_pct` | `(1 - T_unplanned / (T_total - T_approved_maintenance)) * 100` | unplanned episodes |
| `approved_maintenance_minutes` | `T_approved_maintenance` clipped planned AND approved minutes | approved episodes |
| `downtime_minutes` | clipped unplanned episode minutes | unplanned episodes |
| `mttr_hours` | `sum(restored_at - opened_at - paused) / N` hours | restored episodes |
| `mtbf_hours` | `(T_total - T_approved_maintenance - T_unplanned) / N` hours | unplanned episodes |
| `sla_response_pct` | `100 * responded_within_target / responded` | responded tickets |
| `sla_response_avg_minutes` | `avg(first_response_at - opened_at)` | responded tickets |
| `sla_resolution_pct` | `100 * resolved_within_target / resolved` | resolved tickets |
| `sla_resolution_avg_minutes` | `avg(resolved_at - opened_at)` | resolved tickets |
| `sla_response_pct_p1..p4` | `100 * within target / responded` per priority P1-P4 | responded tickets of that priority |
| `sla_resolution_pct_p1..p4` | `100 * within target / resolved` per priority P1-P4 | resolved tickets of that priority |
| `dlp_open_count` | open DLP tickets at period end | itself |
| `dlp_avg_age_days` | `avg(as_of - opened_at)` days, open DLP | open DLP tickets |
| `dlp_aging_bucket_1..4` | open DLP aged `<=30 / 31-60 / 61-90 / >90` days | open DLP tickets |
| `dlp_overdue_count` | open DLP past `dlp_due_at` at period end | open DLP tickets |
| `oncall_ack_pct` | `100 * acknowledged / shifts` | shifts |
| `oncall_ack_avg_minutes` | `avg(acknowledged_at - starts_at)` | acknowledged shifts |
| `oncall_coverage_pct` | `100 * clipped shift minutes / period_min` | shifts |
| `telemetry_readings_count` | readings in period (`om_telemetry_readings`) | itself |
| `telemetry_mapped_pct` | `100 * mapped / readings` | readings |
| `telemetry_unmapped_count` | unmapped readings awaiting human mapping | readings |

SLA targets (minutes per severity), the uptime target and the DLP bucket
edges live in the ONE Settings key `om.metrics` (999748, OFF by default,
declared in the settings registry, saved through
`admin_save_om_metrics`); there is no second KPI settings key. While
`om.metrics.enabled` is false the report is hidden from the library and
runs are refused. The same arithmetic is pinned as pure functions in
`apps/api/src/reports/om-kpi.rules.ts` for unit tests.

## Access

Dashboard view right + membership regions, exactly like the PMO metrics
report: a restricted caller must name a region inside their scope and
never receives an all-regions aggregate. The SQL door re-checks the
session region set (`app.region_ids`) before computing. Every source row
carries `owning_unit` and `custody_holder`; the run filters on both
(`owning_unit`, `custody_holder` in the Report Center and the API) under
FORCE RLS. AI execution stays hard `can_execute=false`; this report is
read-only and adds no AI door.

## Consolidation (part C)

This carrier is the survivor for O&M KPI/metrics. #4467 (migration
999748, metrics/reports) is folded into it below; see
`docs/ops/om-metrics.md`. The KPI report above and the metrics snapshot
door both format the one engine `om_metrics_engine` over the same
source door tables and the one `om.metrics` key; no second metrics
engine and no parallel dashboard. DLP aging in both doors reads the one
DLP source, DLP-flagged `om_tickets`. AI `can_execute=false` hard.
