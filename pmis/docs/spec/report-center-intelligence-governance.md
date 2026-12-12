# Report Center — Intelligence Governance (R1-7)

Wave 4, items P1-4 (risk), P1-5 (benefits), P1-6 (gates), P1-7 (resources).
Migration **10122**. Stacked on R1-6 PR #3949 (`build/v2-r1-6-intelligence-core`).

## What it builds

`POST /reports/governance/compute` computes one governance snapshot per scope
(`all` / `portfolio:<uuid>` / `project:<uuid>` / `site:<uuid>`) per `ref_date` and
stores it in `report_governance_snapshots`. `GET /reports/governance/snapshot`
reads the stored snapshot. `GET/PUT /reports/governance/settings` read and
guard-update the `reports.intelligence_governance` key. Gate is System Admin or
a holder of `reports.view` (the `PermissionAction` enum does not yet carry the
reports actions — same follow-up as R1-5/R1-6).

## The four blocks

- **Risk (P1-4, #3869).** Exposure by band (low/medium/high/critical) and
  status, top N risks, a 12-week exposure trend from the exposure snapshots,
  and escalation: escalate when total exposure reaches `exposure_crit`, when
  any open critical risk exists, or when any response is overdue. The risk
  subscore is `100 − min(100, critical×15 + high×5 + medium×2)` over OPEN
  risks; null when the scope has no risks at all.
- **Benefits (P1-5, #3864).** Realization per benefit against baseline and
  target, from the registers directly; the realized value prefers the latest
  J-1 review row, else the register value. `realization_pct =
  (realized − baseline) / (target − baseline) × 100`. Reviews due within
  `review_due_days` and overdue reviews are counted; goal links are counted
  within the scope's benefits. The benefits subscore is the mean realization
  percentage clamped 0..100; null when no benefit is computable.
- **Gates (P1-6, #3871).** Stage-gate state per subject (member projects for a
  portfolio scope, the project and its sites for a project scope, the site for
  a site scope, all region-visible sites for `all`), capped at 50 subjects with
  a `truncated` flag. Status counts, `readiness_pct = complete / checked`, the
  current gate per subject, and the latest 10 decisions. READ-ONLY: this PR
  never writes a gate decision; decisions are made only through the PMO gate
  workflow.
- **Resources (P1-7, #3868, J-4).** Allocation loads and conflicts per region
  of the scope's sites over `ref_date .. ref_date + horizon×7` days, top 25
  loads and top 10 conflicts by load, mean load, and forecast gaps (the
  over-capacity items). Heatmap and forecast are READ through the J-4 readers
  for a portfolio scope; the heatmap/forecast COMPUTE writers are never called
  from a snapshot — creating a forecast is a planning act, not a snapshot read.

## Health wiring (R1-6)

`report_governance_health_subscores(scope_key, ref_date)` prefers the latest
stored governance snapshot at or before `ref_date`, else computes the two
blocks in memory without storing. Migration 10122 redefines R1-6's
`report_intel_compute_row` so a recomputed intelligence snapshot carries the
governed risks/benefits subscores as health inputs, and the governance
compute contributes those inputs to the one dictionary (#3913, guarded).
The health score itself is the one dashboard-rollup computation (#3921,
banded by the one thresholds store #1944), read through
`report_intel_canonical_health` — never a weighted mean here, and no health
bands/weights in these settings. A stored intelligence snapshot keeps its
old subscores until it is recomputed. The resources subscore is NOT wired
here — R1-6 already computes it from the J-1 metric.

## Settings (`reports.intelligence_governance`, OFF by default)

`risk` {exposure_warn 100, exposure_crit 200, top_n 10, trend_weeks 12},
`benefits` {realization_warn 50, review_due_days 30}, `gates` {due_days 30},
`resources` {load_warn 85, load_crit 100, forecast_horizon_weeks 12},
`snapshot_retention_days` 365. Guarded setter
`admin_set_reports_intelligence_governance(config, reason, version)` —
System Admin, reason, step-up, If-Match — validates every range and that
warn < crit for exposure and load.

## Adapters

Every PMO reference is guarded (`to_regclass` / `pg_proc` + dynamic SQL), so
the migration applies on main alone and each block activates when its source
lands: #3869 risks, #3864 benefits, #3871 gates, #3868 allocation, J-4
capacity. Until then each block reports `available: false` with the named
reason (`pmo_risk_absent`, `benefits_register_absent`, `pmo_gates_absent`,
`pmo_allocation_absent`) and the health subscores stay `pending_r1_7`.

## Audit, retention, reset

Compute and purge write `log_audit_write` rows
(`report_governance_compute`, `report_governance_purge`) with entity module
`report_governance_snapshot`. `report_governance_purge()` drops snapshots
older than `snapshot_retention_days`. `data_reset_plan()` KEEPs
`report_governance_snapshots`.

## Verification

Scratch database, stacked base (main stubs + migration 10121 + migration
10122), both migrations applied twice with 0 errors. Main-only smoke:
key-off refuses; setter validation; all four blocks unavailable with the named
reasons; R1-6 wiring preserved (`pending_r1_7`); get / not_found /
purge / audit. Adapter smoke (PMO-shaped stubs): risk subscore 78 with
escalation and a 12-week trend; benefits mean realization 80, 2 reviews due,
1 overdue, 1 goal-linked benefit; gates 3 subjects (33.33% readiness) for
`all`, 4 subjects (25%) for the portfolio; resources mean load 86.67, 1 over,
1 tight, 1 forecast gap; heatmap + forecast present for the portfolio scope
only; recomputed intelligence inputs with risks 78
(`pmo_risk`) and benefits 80 (`pmo_benefits`); non-member `not_found`.
Vitest suite `report-governance.test.ts` covers the key gate, the seed
defaults, the all-unavailable snapshot, the wiring guard, the non-member
path and the purge (CI runs it on the PR).
