# PMO bundle J-3 — baseline and measurement

- Migrations: 9680–9686 (mirrors `db/sql/9680_baseline_writer_cutoff.sql` … `db/sql/9686_baseline_settings_counters.sql`).
- Contracts: 0.15.9680–0.15.9686.
- Source of truth: `docs/specs/pmo-bundle-j3-baseline-measurement.md` (this file) and the final proposal §2.3 (items 3أ–3و).
- Status: built in PR `agent/pmo-bundle-j3-baseline`. Merge order: **J-1 first, then J-3** — J-3 builds against the project object of J-1 and records the dependency explicitly; it does not create the project object itself.

## 1. The chosen writer (3أ)

The fuller writer is **#2958**: per-entry save with the milestone-order rule, a draft seeded from the latest approved version, a Settings UI, region-filtered delegation, Master-import core reuse, and the PR #950 variance hook. **#3179 is closed** (draft-from-proposal only, API-only, no entry editing). Both define `baseline_versions_json()`; only one writer can merge, and it is the #2958 writer built here.

Migration 9680 adds the cut-off date to `baseline_versions` (`cut_off_date date`) and the project link (`project_id uuid`, plain uuid with **no foreign key** — J-1 adds the FK when the project object lands). Lifecycle: draft → approved → superseded (`baseline_create_draft` ← `baseline_entry_save` ← `baseline_version_approve`). The draft is seeded from the latest approved version by default, or from `baseline_proposal` (`seed: proposal`, the one capability #3179 had that #2958 lacked). A project-scoped draft is refused with `precondition_failed` naming J-1 while the project object (and `sites.project_id`) do not exist. Version numbers are taken under `LOCK TABLE baseline_versions IN EXCLUSIVE MODE` before `max(version) + 1`. Approval requires a cut-off date while `pmo_baseline.require_cut_off` is on, requires a non-empty version, and supersedes every other approved version through a plain status UPDATE so the PR #950 variance capture still fires. Region-filtered delegation for writes is a documented follow-up: no `baseline` delegation mapping exists on main, so writes stay System Admin and reads stay region-filtered (`wf_actor_regions('sites', 'view')`); the scope is not widened silently.

## 2. Cost matching and the earned-value gate (3ب)

Migration 9681 adds `pmo_baseline_costs` (planned cost per version, site and currency) and `pmo_baseline_cost_matches` (planned, actual invoices, actual labour, labour hours, labour-cost completeness, actual cost, variance, period). `pmo_baseline_cost_match` runs only on an approved version with a cut-off date. Invoices follow the register rule of 0.15.594/0.15.673 (latest version only, never Cancelled); labour follows approved timesheet weeks up to the cut-off (`pmo_labour_actual`), at the person's rate or the default rate, and a match with labour hours but no rate is `labour_cost_incomplete`, never costed at zero.

**Earned value is not declared valid until an approved baseline and a matching exist** (ق-3). `pmo_evm_status` returns `valid` only then; otherwise `unavailable` with reasons (`no_approved_baseline`, `no_cost_match`, `labour_cost_incomplete`, `no_progress_source`) and every money value null. Progress follows 0.15.594 (the approved share of milestone-counting tasks); PV is the planned cost times the share of dated milestones due by the data date; CPI = EV/AC, SPI = EV/PV, EAC = BAC/CPI. With `require_cost_match` off, the service may compute a live, unstored value marked `live`; a missing progress source is a warning, not a gate failure.

## 3. Financial periods (3ج)

Migration 9682 adds the new object `pmo_financial_periods` (code, label, start/end dates, currency, status open/closed). `pmo_financial_period_save` refuses overlapping periods per currency; `pmo_financial_period_close` freezes, never deletes — matches that already point at the period stay readable. `pmo_financial_period_match(date, currency)` returns the open period covering the date. **Period matching never consults ERP permissions or links**: the object is separate from the ERP-permission check by design.

## 4. The "unavailable" state (3د)

Migration 9683 adds `pmo_evm_availability` (a projection of `pmo_evm_status`, one source of truth) and `pmo_task_progress` (operational progress with no baseline, cost or period in its path). When inputs are unavailable, EVM shows `unavailable` with reasons; operational progress keeps running, and `progress_pct` is null — never zero — with no milestone-counting tasks.

## 5. Actuals integration H-08 (3هـ)

Migration 9684 adds `pmo_person_rates` (one hourly rate per person, in the currency they are paid in) and the actuals readers `pmo_task_actuals` and `pmo_actuals_summary`. Timesheet 1452 hours feed task completion % and actual-cost matching for EVM: per-task hours and labour cost summed per entry at that person's rate, null when any entry lacks a rate; the summary reports hours without a rate, hours and cost under the default rate, and whether the cost is available. Only approved weeks count while `pmo_baseline.require_approved_weeks` is on. This unblocks the M06 verification constraint. The manual benefit path (PMO-11 #3864) is untouched: automatic actuals where a source exists, declared manual entry where not — neither is dropped.

## 6. Shared scenario identity (3و)

Migration 9685 adds `pmo_scenarios` (code, kind funding/capacity/schedule/combined, status draft/active/archived) and `pmo_scenario_refs` (source kind funding/capacity/schedule/simulation, source id as text until #3863/#3873/#1933 land). One shared scenario identity links funding scenarios and capacity/schedule simulation. The delivery-scenario applicability of migration 0052 (new_build/expansion/hot_swap/cold_swap/relocation) is a different domain and **stays separate by design**.

## 7. Settings, counters, rollup (9686)

Migration 9686 patches the five `pmo_baseline` keys into the system-values catalogue (`require_cut_off` true, `require_cost_match` true, `default_hourly_rate` 0 = unset, `require_approved_weeks` true, `include_unbillable` true), adds `pmo_baseline_counters()` (cheap aggregates only) and `pmo_baseline_rollup(uuid[])`. The rollup takes **any number of project ids** (the N-project rule: 1, 2, 3, 4, 5 or more — no fixed limit anywhere); `project_ids: null` means all versions. Until J-1 lands, `j1_pending` is true and per-project rows are empty.

## 8. Data reset

`pmo_baseline_costs` and `pmo_baseline_cost_matches` delete with sites (matches before costs before the baseline marker); `pmo_financial_periods` and `pmo_person_rates` keep; `pmo_scenarios` and `pmo_scenario_refs` delete with sites (refs before scenarios).

## 9. What this bundle does not claim

No PMO-specific load evidence exists: main carries a real load run (`docs/ops/load-test.md`: 100 users/1000 sites, p95 744 ms) but nothing PMO-specific. This bundle makes no PMO load claim; acceptance checks run at N-project scale in tests, not as a live load run.

## 10. Dependencies

- **J-1 (project object)**: merge first. Until it lands, project-scoped drafts are refused, `project_id` has no FK, and the rollup reports `j1_pending: true`.
- **#2958 / #3179**: do not touch; the coordinator handles their fate. J-3 builds the chosen writer's capabilities per §2.3.
- **PR #950**: the variance hook still fires on approval (plain status UPDATE).
- **#3863 / #3873 / #1933**: scenario refs stay text until those land.
- **JOBS/SMTP/VAPID**: wiring and settings only; runtime activation happens only in the isolated test environment later.


Engine unification (package D): `pmo_scenarios`/`pmo_scenario_refs` (9685) is the ONE scenario identity. Monte Carlo (#3915 survivor), portfolio optimization and roadmap scenarios are consumers: they link via `source_kind` monte_carlo/portfolio/roadmap and create no second scenario identity store. Merge order: J-1 (#3913) → J-3 (#3914) → J-4 (#3915).
