## 2026-12-12 (ReportIntelligenceGovernance): risk, benefits, stage-gate and resource governance snapshots (R1-7, #836, #838)

**Feature.** The governance layer of the Report Center intelligence. `POST /reports/governance/compute` computes one snapshot per
scope (`all` / `portfolio:<uuid>` / `project:<uuid>` / `site:<uuid>`) per `ref_date` and stores it in
`report_governance_snapshots`: a risk block (exposure by band and status, top risks, 12-week trend, escalation),
a benefits block (realization against baseline and target, review due and overdue, goal links), a stage-gate block
(status counts, readiness, current gates, latest decisions — read-only), and a resources block (allocation loads,
conflicts, mean load, forecast gaps, heatmap and forecast reads). `GET /reports/governance/snapshot` reads the
stored snapshot; `GET/PUT /reports/governance/settings` read and guard-update the `reports.intelligence_governance`
key (risk thresholds, benefits review windows, gate windows, load thresholds, forecast horizon, snapshot retention),
OFF by default. Migration 10122. The risk and benefits blocks also feed the R1-6 health subscores, so a recomputed
intelligence snapshot carries the governed risks and benefits scores instead of the pending placeholder.
The #3869 risk, #3864 benefits, #3871 gate and #3868 allocation adapters activate when those PRs land; until then
each block reports itself unavailable and says what is missing instead of a misleading zero. The gate decision log
is read-only here — gate decisions are made only through the PMO gate workflow, never from a report snapshot.
- Exact-head CI repair (2026-12-19): registry guard 9990 declares `reports.intelligence_governance`; OpenAPI governance paths added; migration reservations for 10122/12633/9990; architecture and Structurizr counts re-measured on this carrier.
