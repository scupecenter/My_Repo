# O&M metrics and reports (999742, PR6 of 8)

Uptime, MTTR, MTBF, SLA compliance and DLP aging, computed once in
`om_metrics_compute` from the PR5 fault ledger and the existing
`warranty_dlp` register. Off by default (`om.metrics`).

Approved formulas: downtime is the overlap of CM/EM fault intervals with the
period (PM is planned and never downtime); uptime % = 100 x (period -
downtime) / period, clamped to [0, 100]; MTTR = mean restore time of faults
restored in the period; MTBF = uptime hours / failures reported in the
period; SLA compliance = restored on time / restored total; DLP aging
buckets open warranty claims (Raised/Accepted) at 0-30, 31-60, 61-90 and
91+ days. Empty denominators yield null, never invented numbers.

Reports pass the generalised platform scope from 999741: the report door
checks `report_center`, snapshots check `exports`, snapshot lists check
`reports` — FORCE RLS, custody scope and project scope unchanged. Snapshots
are stored per project/period with the formula version and audited.

API: `GET/PUT /settings/om-metrics`, `GET /om/metrics`,
`POST/GET /om/metrics/snapshots`.
