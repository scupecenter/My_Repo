## 2026-12-12 (ReportIntelligenceCore): computed portfolio + project health, EVM and forecasting (R1-6, #837, #828)

**Feature.** The intelligence core of the Report Center. `POST /reports/intelligence/compute` computes one snapshot per
scope (`all` / `portfolio:<uuid>` / `project:<uuid>` / `site:<uuid>`) per `ref_date` and stores it in
`report_intelligence_snapshots`: a 0..100 health score with bands, six subscores (schedule, finance, scope, resources,
risks, benefits), SPI/CPI tiles, a PV/EV/AC S-curve, a conical EAC range, Monte Carlo dates, and — for portfolios —
the rollup, portfolio health, investment ranking and strategic fit. Health is COMPUTED; there is no hand-entered
health anywhere. `GET /reports/intelligence/snapshot` and `GET /reports/intelligence/portfolio/:id` read the stored
snapshot; `GET/PUT /reports/intelligence/settings` read and guard-update the `reports.intelligence` key (EVM
thresholds, health bands and subscore weights, S-curve sampling, snapshot retention), OFF by default. Migration 10121.
The J-1 metric dictionary, J-3 EVM and J-4 Monte Carlo adapters activate when those PRs land; until then the engine
computes from the main tables and reports what is missing instead of a misleading zero. J-4 stores Monte Carlo
p50/p80/p95 (not the spec's P85) — the result names the stored percentiles exactly; nothing is interpolated.
- Exact-head CI repair (2026-12-19): registry guard 9997 declares `reports.intelligence`; restacked on main; architecture and Structurizr counts re-measured on this carrier.
- Unioned 2026-12-19 with main 83b0f66bada7 (dashboard site health, migration 9999): architecture and Structurizr counts re-measured on the union (982 migrations, 981 mirrors, 1935 paths, 2437 operations).
- Authority repair (2026-12-19): the shared `all` scope is System Admin only for compute and read (no cross-region snapshot leak or partial overwrite), and a project snapshot carries its portfolio Monte Carlo only for a portfolio member; regression test added.
- Snapshot-read repair (2026-12-20): `report_intelligence_get` re-checks portfolio membership for the reader of a project snapshot, so Monte Carlo stored by a member/admin compute is withheld (`portfolio_membership_required`) from a non-member project viewer; regression test added, 10121 mirrors byte-identical.
- Policy-role repair (2026-12-20): the snapshot policies `rls_select` / `rls_seed_write` in 10121 now name their roles explicitly (application/migrator/reset/door-owner list built from `pg_roles`, sham and pmis spellings), never PUBLIC; predicates and grants unchanged, so nothing widens. Regression test added, 10121 mirrors byte-identical.
