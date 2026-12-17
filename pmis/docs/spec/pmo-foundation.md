# PMO foundation — bundle ج-1 (unified foundation)

Status: built in this pull request, on `main` @ `490bead900c28ed4e15e866da6043eeb061a09f8`.
Migrations 9643–9646 (mirrors `db/sql/9643_pmo_projects_portfolio.sql`,
`db/sql/9644_pmo_strategy.sql`, `db/sql/9645_pmo_metrics.sql`,
`db/sql/9646_pmo_benefits_contractor_alerts.sql`), contract 0.15.9643.
Spec for the PMO proposal §2.1 (items 1أ–1ل); decisions ق-1 (one portfolio model)
and the N-project rule (any number of projects, no fixed limit) apply throughout.

## What it is

The foundation under the PMO dashboards: the project object, one portfolio model
with enforced membership levels, the strategic layer above the portfolio, the
shared metrics dictionary with a reference date, the benefit→goal link, the
contractor existence/freshness check, the alerts bar, the export dialog and the
settings UIs, and the settings landing page that links the seven scattered
settings pages (no code moved).

## Decisions (approved 2026-12-11, rule 3)

- **One portfolio model (ق-1).** `#3488` is the portfolio; `#3096` stays
  display-only and is not deleted. Levels are enforced roles
  (`executive` / `pmo` / `delivery` / `operator`); `#1325` is the role carrier. Membership
  restricts what the dashboard shows, beyond regions.
- **N projects.** A portfolio holds any number of projects; a project belongs
  to at most one portfolio (`UNIQUE` on `pmo_portfolio_projects.project_id`).
  Rollups, metrics, filters and exports loop over all projects; no fixed count
  anywhere. Acceptance covers several projects, not only a two-project sample.
- **The `ALL` portfolio is explicit membership, not auto-every-project.**
  Migration 9643 seeds portfolio `ALL` (`All projects`); a project is in it
  only when a `pmo_portfolio_projects` row says so. This is a deliberate
  reconciliation point against #3488.

## What changes

### 1أ — The project object (9643)

- `projects` (`code` unique, `name_en`, `name_ar`, `status`
  draft/active/on_hold/terminated/complete, `row_version`).
- `sites.project_id` FK nullable `ON DELETE SET NULL` + index.
- `pmo_portfolios`, `pmo_portfolio_projects`, `pmo_portfolio_members`
  (level executive/pmo/delivery/operator).
- View `pmo_portfolio_sites` (portfolio → site membership).
- Readers `pmo_project_json`, `pmo_portfolios_json`, `pmo_portfolio_json`,
  `pmo_projects_json`, `pmo_portfolio_members_json`,
  `pmo_portfolio_sites_json`; writers `pmo_project_save`,
  `pmo_portfolio_save`, `pmo_portfolio_member_save/remove`,
  `pmo_project_assign_site/unassign_site` (admin + reason + If-Match on
  `row_version` + audit).
- `pmo_portfolio_rollup(portfolio, ref_date, user)`: totals over all projects
  of the portfolio, N-agnostic. `partial` is true only when a portfolio site
  sits in a region the caller cannot view; `excluded` counts those sites and
  lists their region ids (no names). It calls `portfolio_rollup_run()` (migration 2640, #2488, merged) through a `to_regprocedure` guard (result under `portfolio_rollup` with source `2488`; null/`pending_2488` only where 2640 has not run). The `projects` table is the unified 2640 table (member-scoped read policy, `project_members`); 9643 adds the PMO columns and the portfolio layer over it, never a second project model.

### 1ب — Grouping carrier (9643, merge order)

Merge order: #2488, then #3488, then #3870. #3620 (migration 9395, stacked on
#2488) redefines `portfolio_rollup_run()` adding `partial`/`excluded`, and
#3488's `portfolio.service.ts:90` calls exactly that function; the partial
flag does not propagate into #3488's `portfolios_rollup()` (it calls the base
`portfolio_rollup()`). This bundle records `partial`/`excluded` in its own
rollup and leaves the #2488/#3488 reconciliation to the merge of those PRs;
the fate of #1938/#1945 is decided there, not here.

### 1ج — The strategic layer (9644)

- `pmo_strategies`, `pmo_strategy_goals` (`goal_id` FK `goals(id)`).
- `pmo_strategic_fit(project)`: reads the linked goals through
  `goal_links(kind='project')` and `goal_key_results` (current/target averaged,
  capped at 1). The returned `score` is the mean progress 0..1 (null when no
  goals are linked); `weight` is the separate setting
  `pmo_setting('strategy.fit_weight')`, default 30.
- Rebalancing: `pmo_rebalance_runs` / `pmo_rebalance_items` (action
  increase/decrease/hold/terminate), one run per decision.
- Termination pipeline, one flow: `pmo_terminations` /
  `pmo_termination_steps` (project_status / funding_release /
  allocations_release / demand_close). The carrier PRs (#3872, #3868, #3863)
  merged, so migration 9972 completes the pipeline: `pmo_terminate_project`
  sets the project `terminated` and executes the releases in the same
  transaction, scoped to the project's sites plus the demand linked to the
  project — active funding sources close (committed minus disbursed is the
  released amount, recorded per currency), requested and committed
  allocations become released, and submitted, scored and accepted demands
  close with the accepted funding cleared so the ceiling and scenario sums
  drop by exactly the released amount. Every step is `done` with its
  released counts in the step detail and the termination row is `complete`;
  `pmo_termination_rerun` is idempotent and completes a termination recorded
  blocked before 9972 with the same releases. Direct proof:
  `pmo-funding-gate-termination.test.ts` (items 6 and 27).
- Kill/Hold is **not** enforced here: `pmo_stage_gate_decide` only records a
  decision + audit (finding D-05 refuted). Enforcement is ج-4 H-07 work.

### 1د — Membership filter fix F-03 (9643)

`pmo_member_project_ids()` actually filters: a System Admin sees all projects;
any other user sees exactly the projects of the portfolios they are a member
of. The API `GET /pmo/member-projects` returns those ids; the dashboard uses
them. This is the ق-1 gate, enforced in SQL, not in the web client.

### 1هـ — Shared metrics dictionary + ref_date (9645)

- `pmo_metric_definitions` (11 seeded rows): 8 recomputable from inputs
  (project_count, site_count, progress_weighted — site-weighted
  completed/total — on_track_count, at_risk_count, not_started_count,
  sites_per_project_avg, regions_covered) and 3 non-recomputable with a
  recorded dependency (budget_used_pct, funding_committed → #3872;
  allocation_load_pct → #3868).
- `pmo_metric_values` keyed by (scope_key, metric_key, ref_date) with
  `inputs_hash`, `computed_at`, `computed_by`. One storage key per scope
  (`all` or `portfolio:<uuid>`); the shared filter scope is #3874's scope.
- `pmo_metrics_compute(scope, ref_date)` is membership-filtered and upserts;
  `pmo_metrics_get` mirrors #3874's `GET /pmo-reports/metrics/:key/value`.
  The dashboard shows `ref_date` and the computation time, and every
  definition row shows its LIVE computed value for the chosen scope and
  ref_date (`PmoMetricRow`, `GET /pmo/metrics/:key/value`). A metric with no
  computed row yet (its dependency is not merged) shows only its dependency
  note — never a written-in number. The rollup line shows `computed_at`.

### 1و — Acceptance at N-project scale (9645, API test, web test)

The API test builds one portfolio with three projects in regions 7/8/9 and
proves the live data flow (member filter, rollup, metrics, reconciliation,
region drill-down, strategic fit, termination pipeline, alerts) — not object
existence. Probe upgrades live in PMO-15.

### 1ز — Benefit→goal link (9646)

`pmo_benefit_goal_links` (`benefit_id` logical uuid — no FK by design, the
#3867 precedent; `goal_id` FK `goals(id)` CASCADE; `measurement_source`
documented; UNIQUE benefit+goal). Benefit reviews have one home, the
`benefit_reviews` register of #3864 (with `benefits_realization`): there is no
`pmo_benefit_reviews` table, `GET /pmo/benefit-reviews` is a read adapter over
that register and `POST /pmo/benefit-reviews` refuses with code
`use_benefit_reviews_register`. The attach check reads `register_records`
(register_key `benefits_realization`, current, non-voided); until #3864 merges
(no register definition) it answers 422 `unmerged_dependency`, and an unknown
benefit after that answers 404.

### 1ح — Contractor validation control (9646)

`pmo_contractor_check(record_id)` reads `register_records`
(register_key `contractors`, current, latest version) and returns
exists/current/state/version_no/updated_at/age_days/freshness_days/stale/valid.
`valid` is true only when the record is approved and its age is within
`pmo_setting('contracts.contractor_freshness_days')` (default 365). `stale`
is null when the record is not found. A-07: the contractor register is reused
(`resolveContractor` reads contractors; existence validated on create/update);
approvals reuse is ج-2 (2ز), not here.

### 1ط — Export dialog + settings UIs

`PmoExportDialog` is mounted from the PMO dashboard (`/pmo`) and saves the
export section of the `pmo.settings` document. Settings UIs for every section
of the document (export, allocation, reports, and rounding / reconciliation /
strategy / contracts / metrics on the advanced page) live under Settings >
PMO, so no section is API-only; each field has a toggle or input, a sensible
default (notify, audit, overload and unverified inclusion off), and a reason +
If-Match save.

### 1ي — PMO settings landing page

Settings > PMO (`/admin/settings/pmo/overview`) is one page linking the seven
scattered settings pages (screens/goals, alerts/expiry, alerts/rules,
screens/dashboard, data/export, alerts/automation, screens/capacity) plus the
PMO sections. No code moved.

### 1ك — Per-region site lists + return link + rounding bound (9645)

`GET /pmo/regions/{region_id}/sites` returns the site rows with their project
and `return_to: '/pmo'`; the site page links back to `/pmo` when opened with
`?from=pmo`. The same chain runs through the project: every project row on the
dashboard links to `/pmo/projects/{project_id}`, which lists that project's
live sites, each linking to its site page (`?from=pmo`), with a return link to
`/pmo`. No number on any of these pages is written by hand — every count, total
and value comes from the live API response (the shared metrics dictionary, the
rollup, or the row counts of the returned lists). The rounding deviation bound is the setting
`pmo.rounding.deviation_bound` (default 0.01). `pmo_reconciliation_check`
computes project_count / site_count / progress_weighted twice — the rollup
path vs the site-direct path — and reports `reconciled` against the bound.

### 1ل — Alerts / health bar link (9646)

`GET /pmo/alerts` returns on-hold projects, stalled projects (active, no site
in progress/completed) and the unassigned-site count in viewable regions, plus
the expiry / failed-jobs / link-health strip composed in TypeScript by
`DashboardAlertsStripService` (owners #3459/#3350). `budget` is the string
`unavailable`, never zero.

## The settings document

One versioned `pmo.settings` document (`pmo_setting()`,
`pmo_settings_json()`, `admin_save_pmo_settings()`), nine sections with a
deep merge on save (a partial section save keeps the other fields of that
section): export (default_format xlsx, notify_on_done off, include_audit
off), allocation (default_weekly_hours 40, allow_overload off), reports
(default_scope all, include_unverified off), rounding (deviation_bound 0.01),
reconciliation (enabled on), strategy (fit_weight 30), contracts
(contractor_freshness_days 365), metrics (scope_default all), portfolio (operator_enabled off,
operator_can_manage_members off, operator_can_assign_projects off,
operator_can_assign_sites off — the portfolio-operator capabilities, all off
by default, bilingual in Settings > PMO > Advanced).
`GET`/`PUT /settings/pmo`, ETag from `version`.

## API

`GET /pmo/portfolios`, `POST /pmo/portfolios`, `GET`/`PUT
/pmo/portfolios/{portfolio_id}`, `GET /pmo/portfolios/{portfolio_id}/projects`,
`GET /pmo/portfolios/{portfolio_id}/rollup?ref_date=`,
`GET`/`POST /pmo/portfolios/{portfolio_id}/members`,
`POST /pmo/portfolios/{portfolio_id}/members/remove`,
`GET /pmo/portfolios/{portfolio_id}/sites`, `GET /pmo/projects`,
`POST /pmo/projects`, `GET`/`PUT /pmo/projects/{project_id}`,
`GET /pmo/projects/{project_id}/strategic-fit`,
`POST /pmo/projects/{project_id}/sites`,
`POST /pmo/projects/{project_id}/sites/remove`,
`POST /pmo/projects/{project_id}/terminate`, `GET /pmo/member-projects`,
`GET /pmo/regions`, `GET /pmo/regions/{region_id}/sites`,
`GET /pmo/strategies`, `POST /pmo/strategies`,
`GET`/`PUT /pmo/strategies/{strategy_id}`,
`GET`/`POST /pmo/strategies/{strategy_id}/goals`,
`POST /pmo/strategies/{strategy_id}/goals/remove`,
`GET /pmo/terminations/{termination_id}`,
`POST /pmo/terminations/{termination_id}/rerun`,
`POST /pmo/rebalance-runs`, `GET /pmo/rebalance-runs/{run_id}`,
`GET /pmo/metrics/definitions`, `GET /pmo/metrics/{key}/value`,
`POST /pmo/metrics/compute`, `GET /pmo/reconciliation`,
`GET`/`POST /pmo/benefit-goal-links`, `GET`/`POST /pmo/benefit-reviews`,
`GET /pmo/contractor-check?record_id=`, `GET /pmo/alerts`,
`GET`/`PUT /settings/pmo`. Reads are gated in SQL by portfolio membership;
writes need `admin.settings` edit, or the operator of the own portfolio within
the portfolio settings (rename own portfolio; members/projects/sites only when
their setting is on; never another portfolio, never code/default, never
appointing an operator, never settings), a reason, and If-Match where the row
is versioned, and are audited. A plain member reads the allowed portfolio,
project and site details and cannot edit a site record: membership alone
grants no site write. One portfolio model: `pmo_portfolios` is the survivor;
the P-03 names `project_portfolios` / `project_portfolio_projects` (#3488) are
adapter views over it and their write doors write the survivor; the FT-02
site grouping (#3096) is operational only. Error mapping follows `db-errors.ts`
(not_found→404, duplicate→409, precondition_failed→412, action_forbidden→403,
validation_failed→422); the unmerged-dependency case is `validation_failed`
with an errors item whose code is `unmerged_dependency`.

## Web

`/pmo` (portfolio picker, ref_date input, compute, export, alerts bar, rollup
totals + computation time, project list, region links, metric definitions with
their live values, reconciliation line), `/pmo/projects/:projectId` (the
project's live site rows, return link to `/pmo`), `/pmo/regions/:regionId`
(site rows, return link to `/pmo`), Settings > PMO
(overview + export + allocation + reports). i18n `pmo.*` in `en.json` and
`ar.json` (67 keys each). MSW handlers `handlers.pmo.ts` (in-memory, one
portfolio, three projects, three regions, 11 metric definitions; a metric with
no computed row answers 404, like the real API).

## Not changed / not claimed

- No Kill/Hold enforcement (ج-4 H-07). No allocation→settlement link
  (ج-2/ج-3). No approvals reuse (ج-2 2ز). No deletion of anything; #3096
  stays display-only.
- Dependencies on unmerged PRs (#2488, #3488, #3870, #3865, #3866, #3874,
  #3459/#3350, #1948, #3471, #3881) are recorded in the pull request; the
  build is against current `main` + the specified interfaces.
- No Google key, no secret in code; keys are entered by the customer/admin at
  install via Settings. JOBS/SMTP/VAPID wiring and settings are built; nothing
  is activated live — activation happens only in the isolated test environment
  later.
- `data_reset_plan()`: KEEP `pmo_portfolios`, `pmo_portfolio_members`,
  `pmo_strategies`, `pmo_strategy_goals`, `pmo_metric_definitions`; DELETE
  (part `sites`) `projects`, `pmo_portfolio_projects`,
  `pmo_rebalance_runs/items`, `pmo_terminations/steps`,
  `pmo_metric_values`, `pmo_benefit_goal_links`.

## Tests

- `apps/api/test/pmo-foundation.test.ts`: settings doc + ETag guards, one
  portfolio + three projects, F-03 member/outsider filter, rollup, 11 metric
  definitions, metrics compute + value read, reconciliation, region
  drill-down (`return_to: '/pmo'`), strategic fit (goal + key result 5/10 →
  score 0.5, weight 30), benefit link check against the benefits register,
  benefit-review adapter/refusal, adapter-view kinds, operator own-portfolio
  permission within the settings, plain-member read-only site record, contractor
  check on an unknown record, termination pipeline + rerun (status `blocked`),
  alerts (`budget: 'unavailable'`), non-admin write 403, stale If-Match 412,
  short reason 422.
- `apps/web/src/pages/Pmo.test.tsx`, `apps/web/src/pages/settings/PmoSettings.test.tsx`.
  The dashboard test asserts the live metric values (8 values, including
  33.33), the rollup computation time, the project drill-down to its site rows
  and the return link to `/pmo`.

## Rollout

- Applies to: the PMO dashboard and Settings > PMO, for every user who can
  open them; membership gates what each user sees.
- Does not apply: the existing site-delivery dashboard (unchanged); no data
  or setting changes to existing rows. The seeded `ALL` portfolio starts
  empty; membership is added explicitly.

## Engine unification package C — metrics dictionary + portfolio foundation

- **One dictionary (tables):** `pmo_metric_definitions` + `pmo_metric_inputs` +
  `pmo_metric_values` (9645) are the single source. Definitions are authored
  top-down (formula, inputs, source, drill, unit, kind, active, row_version);
  values are contributed bottom-up by recomputers through
  `pmo_metric_value_record(scope, key, ref_date, value, coverage_num,
  coverage_den, contributor, status, unavailable_reason)`, which stamps
  `definition_version`, `inputs_hash`, `computed_at/by` and enforces
  membership/region visibility. Unavailable is a status with a reason, never
  a silent zero. Scope keys are `all`, `portfolio:<uuid>`, `project:<uuid>`
  and must match the `portfolio_id`/`project_id` foreign keys (CHECK +
  trigger); a project value's portfolio must contain the project.
- **Consumers, not copies:** Report Center, dashboard, PMO, mobile and BI read
  the dictionary; drill, OData and scheduling (#3874) consume it through the
  migrated `pmo.metrics_dictionary` adapter. #3957 visibility reads the one
  membership model; #3988 source index lists dictionary metric keys live.
  Recomputers #3949/#3983 (health/EVM/governance) and #3869/#3978 contribute
  through the contributor door; they define no metric of their own.
- **One project/portfolio model (9643):** `projects` (with `project_type`,
  `region_id`), `pmo_portfolios` (exactly one default), 
  `pmo_portfolio_projects` (a project in exactly one portfolio),
  `pmo_portfolio_members` (level executive/pmo/delivery/operator). The
  `pmo_project_membership` view is the top-down relation every consumer uses.
  Package D note: #3916 membership reads/writes these tables; no second
  membership table may be introduced.
- **Reconciliation:** `pmo_reconciliation_check` compares the portfolio-rollup
  path with the direct site path per scope/ref_date against the recorded
  rounding bound; stored values carry coverage so partial coverage is visible.

## Programme layer in the portfolio rollup (P5)

Portfolio > programmes + direct projects: `pmo_portfolio_rollup` reports `programmes` (list), `totals.programmes` and `totals.direct_projects` when the J-4 programme tables exist, else `programme_basis='unavailable_until_j4'` with nulls. A project in a programme cannot be moved to another portfolio from `pmo_project_save`. Project/portfolio saves emit to the #3471 orchestration intake when present.
