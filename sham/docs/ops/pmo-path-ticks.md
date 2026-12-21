# PMO path ticks — operator note (PMO bundle J-2, migrations 9673 + 9677)

The scheduled ticks (risk snapshot, contract expiry, allocation expiry, financial overrun,
benefit review due, gate due, and the whole-portfolio review cycle) are wired and dormant. Every tick is OFF when seeded, and the daily
job's `pmoTicks()` step runs only the ticks a System Admin has switched on. Runtime activation
happens only in the isolated test environment later, by a separate decision — nothing here activates
JOBS, SMTP or VAPID, sends mail or pushes notifications live.

## The ticks

| Tick | What it does | Source when missing |
|---|---|---|
| `risk_snapshot` | Takes a risk-exposure snapshot for the portfolio/site scope | Calls `pmo_risk_exposure_now()` when it exists; otherwise journals `skipped` with reason `risk_source_not_merged` (#3869) |
| `contract_expiry` | Notifies about contracts expiring within `ticks.contract.notice_days` (default 30) | Auto-terminates expired contracts only when `ticks.contract.auto_terminate_expired` is ON (default off) |
| `allocation_expiry` | Notifies about allocations ending soon | Reads `pmo_allocations` directly |
| `finance_overrun` | Runs the scheduled reconciliation over `pmo_ledger_entries` / `pmo_ledger_matches` | Reports `overrun_checked: false, overrun_reason: 'budget_source_not_merged'` while no budget source exists (J-4 finance work) |
| `benefit_review_due` | Notifies about benefit reviews due | Calls the `pmo_benefit_reviews_due(date)` seam when it exists; otherwise journals `skipped` with reason `benefit_source_not_merged` (#3864) |
| `gate_due` | Marks gate due dates at risk or late against `gates.late_threshold_days` (default 7) | Reads `pmo_gate_due_dates` directly |
| `portfolio_review` | Opens one whole-portfolio review per portfolio per cadence period (`ticks.portfolio_review`: cadence 90 / notice 14 / escalation 7 days, scope sections benefits/gates/finance/demands, notify board), notifies admins and board, marks overdue and escalates once | Estate-wide review while the portfolio table is unmerged; an unmerged scope source reports its basis, never an invented zero |

## Operating the ticks

- Switch a tick on or off: Settings > Data > PMO path, one toggle per tick (System Admin, reason,
  audited). A tick that is off never runs, not even from the daily job.
- Run all enabled ticks now: the "Run all" button on the same page (or `POST /pmo/ticks/run-all`).
  The result reports `ran`, `done`, `skipped`, `errors` and one entry per tick.
- Run one tick now: `POST /pmo/ticks/{code}/run`. A disabled tick returns `skipped` with reason
  `tick_disabled`.
- Every run is journalled in `pmo_tick_runs` (tick, started/finished, status running/done/skipped/
  error, result, error, who ran it). A tick that errors records an error run — the job never dies
  because of one tick.
- Tick parameters live in the `pmo.path` settings document on the same page: contract
  `notice_days` / `auto_terminate_expired`, gate `late_threshold_days` / `due_default_days`.

## The settlement link

Committing an allocation creates exactly one pending settlement for it (the G-S3 link). Releasing
or cancelling the allocation voids the settlement (`voided`, `void_reason`
`allocation_released` / `allocation_cancelled`); re-committing reopens a voided settlement.
Settle a pending settlement from Settings > Data > PMO path (amount, 3-letter currency, reason,
audited) or `POST /pmo/settlements/{id}/settle`. Settlements are never created by hand.

## Gate due dates

Save a due date per gate and subject (`POST /pmo/gate-due`, System Admin, reason, audited). The
computed state is `open`, `at_risk` (due within `late_threshold_days`) or `late` (past due). A new
due date reopens a closed row. The gate-due tick reads these rows.

## Portfolio review cycle

`GET /pmo/portfolio-reviews` lists the cycle reviews with their decision log fields. A review
closes only through `POST /pmo/portfolio-reviews/{id}/decide` (admin.settings edit, outcome,
rationale of 10+ characters, conditions when approved with conditions; audited and mirrored into
the unified decision register when present). A decided review never reopens. The tick itself is
off by default; cadence, notice, escalation, board notification and scope sections are full
settings on Settings > Data > PMO path.
