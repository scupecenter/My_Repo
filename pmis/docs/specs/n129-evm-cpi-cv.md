# [DRAFT-SPEC] N-129: earned value cost indicators (CPI/CV) beside the existing SPI

Source: feature gap study 2026-12-02, item 5 (EVM: CPI/CV beside the existing SPI). Assigned 2026-12-02 15:48.

## What is built

Two cost indicators of the earned value method, computed from data the system already holds:

- **CPI** (cost performance index) = EV / AC. CPI >= 1 means the work done cost less than planned.
- **CV** (cost variance) = EV - AC, in the budget currency. CV >= 0 is on or under budget.

where:

- **BAC** (budget at completion) = the sum of the planned lines of the existing `finance.budgets` setting (0673).
- **EV** (earned value) = the latest approved project-wide progress (`progress_snapshots.is_global`, `actual_pct`, the same source the SPI uses) times BAC.
- **AC** (actual cost) = the amount of every current Invoices record that is not Cancelled, the same read-only computation the planned-versus-actual report of 0673 uses.

Both indicators join the dashboard **catalogue KPIs**: they render in the KPI card with the existing RAG colouring, they are edited in the existing threshold editor, and the existing alert-rules job (`alert_rules_kpi_run`) compares them with each rule's threshold. No new threshold or alert mechanism.

## Settings switch (default OFF)

New setting `dashboard.evm` = `{"enabled": false}`, edited in Settings > Dashboard (English and Arabic). While it is off the two KPIs are not listed, not computed and alert nobody (a pending KPI alerts nobody, the existing rule). Editing follows the existing pattern of `dashboard.finance_readers` (0307): System Admin or an all-regions delegate of settings edit, a reason, If-Match, audited; every signed-in user reads the state.

- `dashboard_evm_state()` (read, every signed-in user).
- `admin_set_dashboard_evm(p_enabled, p_reason, p_version)` (the checked write, audited as before/after).

## Reuse only

- Actual cost: the invoice aggregation of `FinanceBudgetService.report()` (0673), same filters (not Cancelled, latest version, caller's regions of the Invoices register).
- Earned progress: `progress_snapshots` (is_global row, `actual_pct`), the SPI source.
- Thresholds, colouring, alert rules: the catalogue KPI machinery (0348, 0.15.432).
- Setting doors and audit: the 0307 pattern.
- No new table, no register change, no grant or permission widened, nothing is written by the computation.

## Visibility and naming

Generic names (cost performance index / cost variance, EN/AR). A caller with no Invoices register region gets `available: false` for the values, exactly like the 0673 report; the KPIs then stay null.

## Migrations

3180-3209 (confirmed range). 3180: the setting seed, the two doors, and nothing else. The catalogue entries are appended by the API only while the switch is on, so the catalogue function itself is untouched. Mirror file same number and name.

## Out of scope

- Per-site or per-party EVM rows (the progress source is project/region level; a site-level EV needs a site progress source that does not exist yet).
- EAC/ETC forecasting and planned value (PV) curves (needs the plan-freeze cost phasing; later item).
- Any change to the SPI.
