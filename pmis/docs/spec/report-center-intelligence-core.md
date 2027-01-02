# Report center: intelligence core (R1-6, #837, #828)

- **Items:** #837, #828; must-haves P1-1 (portfolio intelligence), P1-2 (computed project health), P1-3 (EVM & forecasting).
- **Migration:** 10121 (`202701021254_report_intelligence_core`, mirror `db/sql/202701021254_report_intelligence_core.sql`).
- **Depends on:** R1-2 (settings page surfaces the key; not uploaded yet — this PR seeds the key so the engine can
  compute before then). PMO dependencies are open PRs, not on main: J-1 #3913 (metric dictionary + portfolio rollup),
  J-3 #3914 (approved baseline + cost matching + EVM), J-4 #3915 (Monte Carlo), #3870 (portfolio board), #3873
  (WBS/scheduling). Every PMO reference is guarded (`to_regclass` / `pg_proc` + dynamic SQL); the migration applies on
  main alone and the adapters activate when the dependency lands.
- **Settings:** `reports.intelligence` (seeded OFF): `evm` thresholds spi/cpi warn 0.90 crit 0.80;
  `s_curve_points` 12; `snapshot_retention_days` 365. No health bands or weights: the one health computation
  (#3921) is banded by the `health_score` context of the one thresholds store (#1944). Guarded setter
  `admin_set_reports_intelligence` (System Admin or full settings delegate + reason + step-up + If-Match + audit).
- **Database:** table `report_intelligence_snapshots` (UNIQUE scope_key + ref_date); functions
  `report_intelligence_compute(scope_key, ref_date)`, `report_intelligence_get(scope_key, ref_date)`,
  `report_portfolio_intelligence_json(portfolio, ref_date)`, `report_intelligence_purge()`, settings pair
  `reports_intelligence_json()` / `admin_set_reports_intelligence(jsonb, text, integer)`; internal adapters
  `report_intel_metric`, `report_intel_site_ids`, `report_intel_can_view`, `report_intel_evm_for_sites`,
  `report_intel_monte_carlo`, `report_intel_compute_row`, `report_intel_portfolio_block`.
- **Formulas (no hidden constants):** `health_score`/`health_band` are read from the one health computation
  (`report_intel_canonical_health`: `all` = the dashboard rollup behind `GET /dashboard/health` #3921; site =
  its region score from the health history #3978 when landed; project/portfolio = `unknown` /
  `canonical_unavailable` until that computation has a score for the scope). The schedule/finance/scope/
  resources/risks/benefits subscores are inputs contributed to the one dictionary, never averaged here.
  Schedule = J-1 `progress_weighted`, else approved milestone-counting tasks / all milestone-counting
  tasks (main tables). Scope = completed sites / active sites. Finance = least(CPI, 1) × 100 from J-3
  `pmo_evm_status` per site (no approved baseline → no finance score, `available:false` with reasons). Resources =
  J-1 `allocation_load_pct`: 100 while load ≤ 100%, then 100 − (load − 100), floored at 0. Risks/benefits are null in
  R1-6 (adapters land in R1-7). EAC cone: eac_mid = BAC / CPI; eac_low/high = AC + (BAC − EV) / CPI_hi/lo with
  CPI_hi = min(CPI × 1.10, 1.25), CPI_lo = max(CPI × 0.90, 0.10) — the cone widens with the remaining-work share.
  S-curve: PV(date) = planned cost × dated baseline entries due by date / all dated entries; EV/AC only at ref_date.
  Portfolio health is the canonical read for the portfolio scope (never a mean of member scores); ranking =
  members by canonical health desc, nulls last; strategic fit is null with source `pending_j1`.
- **Known gaps (recorded, not blockers):** (1) J-4 stores Monte Carlo p50/p80/p95, not the spec's P85 — the result
  carries `percentiles: [50, 80, 95]` and names them exactly; storing P85 needs a J-4 extension, nothing is
  interpolated. (2) The gate is System Admin or `reports.view` (same enum gap as R1-5: no `notify_contacts`-style
  intelligence action exists in `PermissionAction` yet).
- **Snapshot RLS:** ENABLE + FORCE; `rls_select` / `rls_seed_write` name their roles explicitly
  (the application/migrator/reset/door-owner list built from `pg_roles`, sham and pmis spellings),
  never PUBLIC (the 9997 rule in #4065). Predicates and grants are unchanged by the naming.
- **Visibility:** `all` is System Admin only (one shared estate snapshot row; a region-limited actor must neither read an admin-computed row nor overwrite it with a partial one); portfolio = J-1 member, project = `pmo_can_view_project`, site = region-visible. A project snapshot carries its portfolio's Monte Carlo only for a portfolio member: the gate applies at compute time and is re-checked for the reader in `report_intelligence_get`, so a snapshot stored by a member or an admin never leaks Monte Carlo to a project viewer who is not a portfolio member (it reads back `available:false`, reason `portfolio_membership_required`).
- **API:** `POST /reports/intelligence/compute`, `GET /reports/intelligence/snapshot?scope_key=&ref_date=`,
  `GET /reports/intelligence/portfolio/:id`, `GET/PUT /reports/intelligence/settings`
  (`ReportIntelligenceService` / `ReportIntelligenceController`, registered in `app.module.ts`).
- **Tests:** `pmis/apps/api/test/report-intelligence.test.ts` (key-off refusal, seed defaults, site-scope math 100/0,
  stored snapshot + audit, portfolio-unavailable while J-1 is absent, non-member `not_found`, purge).
- **Verified:** migration applies twice on a scratch Postgres 16 against stubs of the main-only objects, with smoke
  checks passing for every case (see the run log): main-only compute 54.17 off_track, site compute 41.67, setter
  validation, and — with J-1/J-3/J-4-shaped stubs — metric-wins schedule 75, finance 89, health 70.77 at_risk, EVM
  cone (eac_low < eac_mid < eac_high), 12-point S-curve, portfolio health 72.69 / block 67.56 / ranking / Monte Carlo
  p50/p80/p95, non-member `not_found`, purge, audit.


Engine unification package C: health subscores are contributed as input metrics (`health_schedule` … `health_benefits` in `pmo_metric_definitions`, #3913) through `pmo_metric_value_record` with coverage and ref_date; unavailable is recorded with a reason, never zero. `health_score` itself is recorded only by the one health computation (#3921, thresholds store #1944). This recomputer defines no metric of its own.
