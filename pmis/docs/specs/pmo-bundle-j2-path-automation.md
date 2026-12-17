# PMO bundle J-2 — Path and automation (migrations 9670–9677, contracts 0.15.9670–0.15.9677)

The path and automation items of the PMO proposal (§2.2, items 2أ–2ز): the demand becomes exactly one
project, a gate decision reaches its owner, one automation registry, six scheduled ticks with the
allocation-to-settlement link, governance that actually routes by type, the minimum-score threshold,
and the PMO decision areas with funding quorum.

## 0. Decisions this bundle rests on (Ahmed, 2026-12-11)

- **ق-2: exactly one project per demand** (21:01 EET). Accepting a demand creates exactly one project,
  guarded once-only (state, `FOR UPDATE`, If-Match `row_version`) with an audit trail. A gate kill
  decision is recorded, notified and escalated; the change to live execution state is MANUAL with
  explicit confirmation (kill is near-destructive).
- **ق-4: Controlling and Directive are behaviourally distinct** (21:02 EET). Switching the PMO type is
  a setting at any time and nothing is lost. The portfolio board is a real body with NAMED members
  (a new role); the System Admin is the fallback/admin.
- **No fixed limit on projects** (21:07 EET). The system works with any number of projects (1, 2, 3, 4,
  5 or more); acceptance covers several projects, not only the two-project sample. "Exactly one
  project" in 2أ stays a PER-DEMAND rule, not a portfolio limit.
- **JOBS/SMTP/VAPID activation stays locked**: the ticks are wired as settings and dormant functions
  only. Runtime activation happens only in the isolated test environment later, by a separate
  decision. Nothing here activates them, sends mail or pushes notifications live.
- **No Google key from Ahmed, ever** (21:06 EET): nothing in this bundle asks for a key.

## 1. The seven items

### 2أ Demand → exactly one project (migration 9670)

| | |
|---|---|
| Spec | `pmo_demands`, `pmo_demand_scores`, `pmo_funding_scenarios` (the #3863 shapes, `CREATE TABLE IF NOT EXISTS`), `pmo_demand_projects` (demand_id PK, project_id UNIQUE, no FK — the projects table is J-1's) and `pmo_demand_project_queue`. `pmo_demand_accept()` is the seam: System Admin, `FOR UPDATE` + If-Match, scored-only, the minimum-score threshold, the funding ceiling, the requester may not decide their own demand, audit, `notify_emit` kind `pmo_demand_accepted` dedupe `title`, link `/pmo-demands`. `pmo_demand_create_project()` is the single creation path (one trigger function), so #3863's `pmo_demand_decide` and this seam create exactly the same one project. A partial unique index allows one open demand per site/requester/normalised title; `pmo_demand_dedupe_check()` and `pmo_demand_intake_capacity()` (open demands against the per-site limit, funding headroom) are the pre-checks. When the project object is not merged yet the project is queued and `pmo_demand_project_drain()` creates it later. |
| Links | Demand → project → site (via `sites.project_id` when J-1 lands) → default portfolio (when J-1 lands). |
| Acceptance | Accepting a scored demand creates exactly one row in `pmo_demand_projects`; a second accept is refused; a duplicate open demand is refused; intake capacity reports the open count and the headroom. |

### 2ب Gate decisions via notify_emit (migration 9671)

| | |
|---|---|
| Spec | `pmo_stage_gate_definitions` (5 seeded gates), `pmo_stage_gate_decisions` (append-only, `evidence jsonb`, `subject_kind`, `quorum_policy_id`), `pmo_maturity_levels` 1–5, `pmo_maturity_assessments` (the #3871 shapes, `CREATE TABLE IF NOT EXISTS`), `pmo_gate_decision_deliveries` (UNIQUE decision/recipient/dedupe_key, `execution_state` delivered/recorded_not_executed/failed) and `pmo_gate_execution_queue` (pending_manual/executed, requested_action kill/hold). `pmo_gate_decision_notify()` claims delivery rows first, then `notify_emit` dedupe `none`; kill/hold → a queue row + escalation kind `pmo_gate_kill_escalation`. A failed delivery never stops the decision (the approval-engine rule). `pmo_gate_execution_complete()` is the manual explicit confirmation (System Admin, reason) and applies the live state in the same transaction: project hold → `on_hold`, kill → `terminated`; site hold → `overall_status` `on_hold`, kill → `cancelled`. A missing subject/table refuses and leaves the row `pending_manual`. |
| Links | Decision → recipients (goal owner + quorum voters from `approval_quorum_policies` via the gate's `quorum_policy_id` + System Admins for kill/hold) → execution queue → manual completion. |
| Acceptance | A go decision is delivered once and the second notify reports it already delivered; a kill decision is recorded `recorded_not_executed` with two delivery kinds and nothing live changes until the manual confirmation, which then applies the live state (site `cancelled`, project hold `on_hold` asserted in the test) and returns `applied` with before/after status. |

### 2ج Unified automation registry (migration 9672)

| | |
|---|---|
| Spec | `automation_flows` + `automation_flow_fires` (the #3471 shapes). `pmo_automation_kinds()` lists `gate_decided` and `demand_accepted` (trigger kind `pmo_event`). `pmo_automation_register()` registers a flow disabled by default (System Admin, reason, audit; notify actions only). `pmo_automation_emit()` finds the enabled `pmo_event` flows, claims a fire row per rule/period/target (a second emit fires nothing), runs notify actions via `notify_emit` — never a raw notification insert — and a failed action un-claims its fire row so a later emit retries it. |
| Links | Registry → gate decisions and demand accepts (both seams call the emit, wrapped so a failing emit never fails the accept or the decision) → `notify_emit`. |
| Acceptance | A registered flow is off until switched on; an emit notifies once and a second emit notifies nobody new; a duplicate code is refused. |

### 2د The six ticks + the settlement link (migration 9673)

| | |
|---|---|
| Spec | `pmo_allocations` (#3868, table only), `pmo_contracts` (#3867, incl. the `pmo_contract_state` enum), `pmo_risk_exposure_snapshots` (#3869), `pmo_ledger_entries` + `pmo_ledger_matches` (#3872), `pmo_ticks` (six ticks, all `enabled = false`), `pmo_tick_runs`, `pmo_settlements` (one per committed allocation, UNIQUE allocation_id), `pmo_reconciliation_runs`, `pmo_gate_due_dates` (UNIQUE gate/subject_kind/subject_id). The settlement link (the G-S3 gap): committing an allocation creates its settlement; releasing or cancelling it voids the settlement; re-committing reopens a voided one. `pmo_tick_run()` dispatches one tick (disabled → skipped; source missing → skipped with the reason; error → an error run, the job never dies) and `pmo_tick_run_all()` runs every enabled tick. The contract tick notifies by default and auto-terminates only when `ticks.contract.auto_terminate_expired` is ON (default off). The daily job runs `pmo_tick_run_all()` under the `pmo_ticks` job code (see §3). |
| Links | Allocation → settlement → site; contract → expiry notice → auto-termination (off by default); ledger → reconciliation; gate due date → gate due tick. |
| Acceptance | All six ticks are dormant (run-all runs 0); a commit creates one pending settlement, a release voids it, a settle records the amount; the finance tick reconciles and reports the overrun as unchecked while no budget source exists (J-4 finance work); the risk and benefit ticks journal their missing sources instead of failing. |

### 2هـ Governance routing + maturity (migration 9674)

| | |
|---|---|
| Spec | `pmo_portfolio_board_members` (portfolio_id uuid with NO FK — the J-1 precedent — + user_id FK, seat chair/member). `pmo_governance_one()` delegates to `pmo_governance(text)` when it exists, otherwise uses the four-type table: supportive {project, false, false, project}, controlling {pmo_approval, true, false, pmo}, directive {pmo_decides, true, true, pmo}, strategic {portfolio_board, true, false, portfolio_board}. `pmo_governance_route()` is one approval path that actually branches by type: supportive → the subject owner; controlling → the portfolio level-'pmo' members; directive → the PMO office/System Admins; strategic → the named board members; the System Admin is always admitted as a fallback and `fallback_used` is reported. Quorum is reported via a guarded `approval_quorum_policies` check and `requires_quorum` is set only for controlling/strategic with an area and an attached policy. `pmo_maturity_measure()` (L1 always; L2 ≥ 1 gate decision; L3 all 5 gates have a decision with evidence ≠ '{}'; L4 ≥ 1 assessment; L5 + an assessment whose evidence has `benefit_review_id`; target from `pmo.maturity`, default 3) and `pmo_maturity_assess()` write assessments. |
| Links | Governance type → route → deciders (named board members for strategic, PMO members for controlling, the PMO office for directive, the subject owner for supportive) → quorum policy → maturity. |
| Acceptance | The four types return distinct routing; a controlling route with no PMO members reports `fallback_used` with admin deciders; board seats save/move/remove; maturity measures L2 → L4 → L5 from live state. |

### 2و Minimum-score threshold (migration 9675)

| | |
|---|---|
| Spec | `UPDATE settings SET value = value || '{"min_total_score": 3.00}' WHERE key = 'pmo.demand'` (only when the key is absent), plus a BEFORE UPDATE trigger on `pmo_demands` blocking status → `accepted` when `total_score` is NULL or below `pmo_demand_min_score()` (0 disables the minimum). The weights still sum to 100 — already enforced in the demand settings — so nothing is done there. The threshold lives in `pmo.demand` only, never in `pmo.path`. |
| Links | Threshold → demand accept (both the seam and the trigger enforce it, so no path bypasses it). |
| Acceptance | Accepting a demand scored 2.5 is refused with `/total_score:below_minimum`; 0 disables the minimum but a score is still required. |

### 2ز PMO decision areas + funding quorum (migration 9676)

| | |
|---|---|
| Spec | `approval_areas()` = #1948's exact 16 rows + 4 PMO rows (`pmo_demand` level on `pmo_demands`, `pmo_stage_gate` single on `pmo_stage_gate_decisions`, `pmo_allocation` single on `pmo_allocations`, `pmo_contract` single on `pmo_contracts`), with #1948's grant lines (incl. REVOKE from `pmis_app`). `pmo_funding_quorum_check()` calls `approval_quorum_evaluate` area `pmo_demand`, value_amount = coalesce(funding_amount, requested_amount); `may_fund` is true when approved or when no policy is attached. `pmo_funding_deciders()` returns the governance route. A BEFORE UPDATE trigger on `pmo_demands` blocks accept while a `pmo_demand` quorum policy exists and has not approved. |
| Links | PMO areas → quorum engine (9120) → funding decisions → governance route. |
| Acceptance | 20 areas are listed, 4 of them PMO; funding is allowed with no policy attached and blocked while a policy is pending. |

## 2. Settings and metrics (migration 9677)

The `pmo.path` settings document (a separate document — J-1's `pmo.settings` writer drops unknown
sections, so this bundle does not extend it): demand `intake_max_open_per_site` 5 / `auto_create`
true / `dedup_window_days` 90; gates `notify_on_decision` true / `due_default_days` 14 /
`late_threshold_days` 7 / `kill_requires_manual_execution` true; automation `enabled` false; ticks
contract `notice_days` 30 / `auto_terminate_expired` false; governance `board_seat_default`
`member`; approvals `pmo_areas_enabled` true. No scoring section — the threshold lives only in
`pmo.demand`. `admin_save_pmo_path_settings()` deep-merges a partial PUT so sibling keys are never
dropped; a stale version raises `precondition_failed` (412). `pmo_path_metrics()` reads live:
demands by status, projects from demands, gate decisions and deliveries, kill/hold recorded,
automation flows and fires, tick runs in the last 24 hours, settlements by status, the last
reconciliation.

Settings > Data > PMO path (System Admin, reason, audited) shows the metrics, the settings, the six
ticks, the flows, the governance types, the approval areas, the settlements, the gate due dates and
the reconciliation runs.

## 3. Jobs

The daily job gains a `pmoTicks()` step: `SELECT pmo_tick_run_all()` inside `runs.run('pmo_ticks', …)`
(which sets the job context, so the tick dispatcher's actor-or-job gate passes), gated by
`jobEnabled('pmo_ticks')`, result field `pmoTicks?` on `DailyJobResult`. The `pmo_ticks` code is added
to `JOB_REGISTRY_CODES` in `job-gate.ts` (default ON when the registry row is missing — the ticks
themselves are all OFF, so nothing runs until a System Admin switches one on). Runtime activation
happens only in the isolated test environment later.

## 4. Dependencies and rebase notes (merge order: J-1 first, then J-2)

- **J-1** (project object, portfolio carrier, `projects` + `sites.project_id` + `pmo_portfolios` +
  `pmo.settings`): J-2 builds against its specified interface. Until J-1 merges, accepted demands
  queue their projects and `pmo_demand_project_drain()` creates them. The API test creates a stub
  `projects` table with J-1's exact 9643 DDL only when the table is absent, and drops it only when
  this run created it; the stub must be removed from the test once J-1 merges.
- **#3863** (demands, 9612): its decide must call the funding-deciders check at rebase; its rebase
  adds `"min_total_score": 3.00` to its `pmo.demand` seed; its raw `INSERT INTO notifications` must
  be rebased to `notify_emit` (the exact call shape is in migration 9670).
- **#3871** (gates, 9795): its `data_reset_plan` patch is broken (its anchor `approval_quorum_policies`
  is not in the plan on main — this is why migration 9795 fails in CI) and must be rebased onto the
  `phase_gate_rules` anchor J-2 uses; its rebase must stop treating Controlling and Directive as the
  same decider and must call `pmo_governance_route()`.
- **#3471** (automation, 4297): its rebase is blocked on 3 true-conflict hunks (a follow-up agent is
  resolving them). J-2 builds against its DESIGNED registry. At rebase #3471 must switch its plain
  `CREATE TABLE` to `CREATE TABLE IF NOT EXISTS` for `automation_flows` / `automation_flow_fires` /
  `pmo_allocations`, and its `automation_flow_notify` raw INSERT must be rebased to `notify_emit`.
- **#3868** (allocations, 9612): same `CREATE TABLE IF NOT EXISTS` rebase note for `pmo_allocations`.
- **#1948** (approval areas, 3000): must keep the PMO rows in `approval_areas()` at rebase and attach
  the engine triggers.
- **#3864** (benefits, 9612): provides the `pmo_benefit_reviews_due(date)` seam at rebase; until then
  the benefit tick journals `benefit_source_not_merged`.
- **#3869** (risk, 9794): `pmo_risk_exposure_now(portfolio_id, site_id, scope, top)` is called when
  present; until then the risk tick journals `risk_source_not_merged`.
- **#3881** (notifications): the new PMO notification kinds deliver immediately (`notify_emit` logs a
  missing kind loudly and still delivers); completing them in `notif_catalogue()` is a recorded
  follow-up for #3881.
- **#3865** (governance, 9612): `pmo_governance(text)` is delegated to when present; J-2's copy of its
  four-type table is the fallback.
- **#3867 / #3872**: the contracts and ledger tables are copied verbatim; their rebase is a no-op on
  these tables (`CREATE TABLE IF NOT EXISTS`).

## 5. Migrations

| # | Item | File |
|---|---|---|
| 9670 | 2أ demand path | `db/sql/9670_pmo_demand_path.sql` |
| 9671 | 2ب gate delivery | `db/sql/9671_pmo_gate_delivery.sql` |
| 9672 | 2ج automation registry | `db/sql/9672_pmo_automation_registry.sql` |
| 9673 | 2د six ticks + settlement link | `db/sql/9673_pmo_scheduled_ticks.sql` |
| 9674 | 2هـ governance routing + maturity | `db/sql/9674_pmo_governance_routing.sql` |
| 9675 | 2و minimum-score threshold | `db/sql/9675_pmo_demand_threshold.sql` |
| 9676 | 2ز PMO approval areas + funding quorum | `db/sql/9676_pmo_approval_areas.sql` |
| 9677 | `pmo.path` settings + metrics | `db/sql/9677_pmo_path_settings.sql` |

9670–9677 were free on main at build time (max migration on main: 9611; J-5 took 9661–9666; J-1 uses
9643–9646). Renumber if a parallel bundle claims one first. Every migration has its byte-identical
Prisma mirror in `apps/api/prisma/schema.prisma`.

## 6. API surface

`PmoPathController` (`/pmo`) + `PmoPathSettingsController` (`/settings/pmo-path`): demands
accept / project-drain / project / intake-capacity / dedupe-check / funding-quorum /
funding-deciders; gate decisions get / notify / deliveries / execution-complete; gate-due list/save;
automation kinds / flows register / enable / emit; ticks list / run-all / run / enable; governance
types / route; portfolio board get / save / remove; maturity get / assess; approval areas;
settlements list / settle; reconciliation runs; path metrics; path settings get / put. Reads need the
dashboard module view; writes need admin.settings edit, a reason and If-Match where the row is
versioned (428 without, 412 on a stale version). Errors follow the shared mapping:
validation_failed → 422 with `errors[]`, not_found → 404, duplicate → 409, invalid_transition → 409,
precondition_failed → 412.

## 7. Tests

- `apps/api/src/pmo-path/pmo-path.test.ts` (7 cases): case A queue → drain + threshold 2.5 → 422
  `/total_score:below_minimum` + requester-own → 409; case A immediate create, exactly one
  `pmo_demand_projects` row; case B go decision delivered + notify dedupes + kill recorded with 2
  delivery kinds + manual execution-complete then 404; automation register/enable/emit dedupes;
  six dormant ticks, contract expiry notify without auto-terminate, gate-due at-risk, settlement
  commit → pending / settle / void-on-release, finance reconciliation with overrun unchecked,
  risk/benefit ticks journal missing sources; governance types + controlling route fallback + board
  seat/move/remove + maturity L2 → L4 → L5; approval areas (20 total, 4 PMO) + funding quorum
  no_policy + settings GET/PUT (428/412/403, deep-merge keeps siblings, `min_total_score` rejected
  422) + metrics.
- `apps/web/src/pages/settings/PmoPathSettings.test.tsx`: the page renders (metrics, settings, six
  dormant ticks, flows, governance types, approval areas) and the section is listed under the Data
  tab for a System Admin.


Engine unification (package D): embedded sibling CREATE TABLE copies removed (demand #3863, gates/maturity #3871, automation #3471, allocations #3868, contracts #3867, risk snapshots #3869, ledger finance, board members). Portfolio membership ONE store: #3913 `pmo_portfolio_members` (board=executive+board_seat). PMO type/governance delegate to #3865, null/pending until merged, no seed/default/copy. Automation registers into #3471 registry (pending until merged); ticks register in job_registry `pmo_ticks`. Triggers on sibling tables created guarded only when survivor exists. Merge after survivors.
