# O&M metrics and reports (999748, folded from #4467)

Uptime, MTTR, MTBF, SLA compliance (response + resolution, overall and per
priority P1-P4) and DLP aging, computed once in `om_metrics_engine`
(999725) and formatted by `om_kpi_json` (region Report Center door) and
`om_metrics_compute` (project snapshot door) from the shared source door
tables `om_noc_events` / `om_tickets` (unified `IF NOT EXISTS`
definitions in 999724 and 999725). DLP has one source: DLP-flagged
`om_tickets` in both doors. ONE settings key `om.metrics`, OFF by default,
carries the switch, uptime target, SLA minutes per severity and DLP
bucket edges for both doors; there is no second KPI key.
This carrier is the KPI/metrics survivor: the same exact formulas run in
the Report Center ready report `om_kpi` (999725); there is no second
metrics engine and no parallel dashboard.

Exact approved formulas (NULL when N=0, never 0 or 100):

- `uptime_pct = (1 - T_unplanned / (T_total - T_approved_maintenance)) * 100`
- `mttr_hours = sum(restored_at - opened_at - paused) / N_restored`
- `mtbf_hours = (T_total - T_approved_maintenance - T_unplanned) / N_failures`
- SLA response/resolution compliance per priority P1-P4 (critical=P1,
  high=P2, medium=P3, low=P4; targets from Settings `om.metrics`)
- DLP aging buckets open DLP-flagged `om_tickets` at 0-30, 31-60, 61-90
  and 91+ days in both doors (one DLP source).

`T_approved_maintenance` is the clipped overlap of planned AND approved
maintenance; `T_unplanned` is the clipped unplanned overlap net of
documented paused minutes. Doors fail closed on actor + project
visibility (`om_metrics_scope_check` for the report_center / exports /
reports surfaces) under FORCE RLS. Snapshots are stored per
project/period with formula version 2 and audited. AI `can_execute=false`
hard; on-premise; `project_id` NOT NULL; no tenant/SaaS.

API: `GET/PUT /settings/om-metrics`, `GET /om/metrics`,
`POST/GET /om/metrics/snapshots`.
