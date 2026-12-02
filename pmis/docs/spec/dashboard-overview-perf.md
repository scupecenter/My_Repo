# perf(dashboard): dash_overview reads partial credit once per call (migration 1360)

Status: BUILT in this PR (part 1 of the export time work). Product: Telecom Site Delivery Workspace. Non-AI, additive.

## Why
GET /dashboard/export on 1000 synthetic sites stays over its 2000 ms budget on several heads (2134 to 2323 ms). The diagnostic of PR #1401 (CI run 46568585092) measured, per call on the 2 vCPU runner: dash_overview 1.3 s; the export about 1.75 s at best; three dash_overview at once 1.9 s. Function self time of one call: dash_sec_delay 340 ms, progress_partial_credit 304 ms over 42,832 calls, dash_build_items 120 ms self (428 ms with the calls), dash_ps_rows 109 ms, dash_build_tasks 108 ms, dash_build_facts 102 ms.

## What this PR changes
- `progress_partial_credit()` (the setting "partial credit", STABLE, SECURITY DEFINER, fixed search_path) cannot be inlined, so the item-count query that fills `_dic` ran it once for every task row. Migration 1360 patches the stored text of every function that calls it (today dash_build_items) so the call is a scalar sub-select, `(SELECT public.progress_partial_credit())`. That is an uncorrelated InitPlan: it runs once per statement.
- Same value, same result: a STABLE function sees one snapshot in a statement. Nothing else in the query changes.
- Patched by stored text like 0959 (owner and grants stay), idempotent, raises when no function calls the setting. Mirror `db/sql/1360_dash_overview_perf.sql`, identical.

## Not changed
Security and permission logic, grants, the setting itself and its Settings page, every figure, the 2000 ms budgets, the assertions and the rounds of dashboard-perf, CI configuration.

## Tests
`test/dashboard.test.ts`, "dash_overview reads partial credit once, with the same result (1360)": in one rolled-back transaction the same dash_overview call is made with the migrated functions and with the old text put back, partial credit off and on; the two results (without the meta block) must be equal. A second test checks no bare call is left.

## Next parts (separate PRs, after the numbers of this one)
- dash_sec_delay (340 ms): the plan of its statement is being collected by the diagnostic PR #1401.
- The CW and TE sheets of the export reusing the work of the main read (they are the same calculation with a view).

## Rollout
- Applies to: every caller of dash_overview (GET /dashboard, /dashboard/export, snapshots, project status), always, with no option: the figures do not change.
- Does not apply: any setting, permission or screen. Nothing is automatic or optional.
