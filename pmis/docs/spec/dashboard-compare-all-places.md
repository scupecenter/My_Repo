# Dashboard Compare with: the places left out of DB-P10 (DB-P10b)

Status: steps 1 (tables and list totals) and 2a (map legend chips) are on main. Step 3 (finance and ops, `ref_date` of `GET /dashboard/ops`) is built in the draft PR for branch feat/dash-compare-ops-asof (contract 0.15.1800). Step 2b (per-site marker) is not built yet. Product: Telecom Site Delivery Workspace. Non-AI, additive.
Status: steps 1 (tables and list totals) and 2a (map legend chips) BUILT in this PR; 2b (per-site marker) and 3 (finance and ops) follow in this order. Product: Sham PMIS. Non-AI, additive.

## Why
DB-P10 (#1234, migration 1074, option `all_cards`) put the change chip on the headline cards and left out the map, tables, lists and the finance and ops cards. That exclusion was not agreed: "one period for all cards" must cover them. This spec says, for each place, how it takes the same `cmp` period (none, week, month), where the earlier figure comes from, and what it cannot show.

## Rule for every place
- The period is the page `cmp` and its earlier reference date (`compareRefDate`), as in N-066 and DB-P10. No second control, no new URL parameter.
- The chip is the existing `ChangeChip` (arrow, signed change, good/bad colour from `goodUp`). When the earlier figure is missing the chip is not shown, never a zero.
- It follows the existing Settings option `dash_compare_all` > `all_cards` (Settings > Screens > Dashboard, off by default). No new setting: the option already says "all cards".
- Permissions: an earlier figure has the same visibility as the current one. Nothing is shown that the caller may not read today.

## 1. Tables (regions, pipeline milestones, streams, SLA by stage, health, delay)
- Source: the earlier `GET /dashboard` response that DB-P10 already reads (`prevDash`). It carries `regions.items`, `pipeline.nodes`, `streams.items`, `sla.by_stage`, `health` and `delay` for the earlier date, with the same filters.
- Change: a chip beside the progress, completed, in progress and late figure of each row, matched by the row key (region id, milestone code, stream code, stage code). A row that exists on one side only shows no chip.
- No new request, no API change. Applies.

## 2. Lists (late tasks, issues by owner, delay items, needs-attention strip, stale card)
- A list is rows, not one number. The chip goes on the count in the list header and on the owner or party rows that carry a count: `issues.open_total`, `issues.by_owner[].count`, SLA late counts, delay late working days. These are in `prevDash` for the earlier date (issues and SLA are computed as of the date from dated facts, see `basis.note`).
- The needs-attention strip and the stale card read live endpoints (`dashboard/alerts-strip`, `dashboard/ops`) that use today's date. Their count of open issues and late tasks takes the chip from `prevDash`. Their count of decisions to act on and of idle items has no earlier figure today, so these two counts follow section 4 (as-of ops) and show no chip until it lands.
- Applies, with that limit stated on screen by the hover hint.

## 3. Map
- The map points and the lights are the live site state (`GET /dashboard/site-map` has no reference date). Two parts:
  - The header counts by overall status and the On-Air count take the chip from `prevDash.headline` (already read). Applies, no request.
  - A per-site "changed since" marker (a site that reached a milestone between the two dates) needs the site-map read to accept an optional `ref_date` and use the same dated facts as the dashboard (actual dates up to the date). It is additive and read-only (no migration, same regions and the same row level security). The build confirms the reuse of the dashboard rule first; if the as-of rule cannot be reused without touching it, the marker is not built and the reason is reported, and the header chips stay.

## 4. Finance and ops cards (`GET /dashboard/ops`: finance, invoices, warehouse pending, stale, changes, actions, orders, quality, approvals)
- Today they read the latest approved version of each register record and age it against the current date (`financeSection`, `invoicesSection`, `staleSection` in `dashboard-ops.service.ts`). `register_records` keeps every version (`version_no`, `approved_at`), so the earlier figure is rebuilt without a snapshot table.
- Change: `GET /dashboard/ops` takes an optional `ref_date`. For a date, each record takes its latest approved version with `approved_at` on or before the end of that day, and ages are counted against that date instead of the current date. Without `ref_date` nothing changes.
- The page reads it only when `cmp` is on, then shows the chip on each card total (advances approved and disbursed, open invoices and overdue, pending warehouse movements, stale items, change requests).
- Limits, stated by the hover hint: a record hard-deleted or moved to another region after the date is not rebuilt; budget and plan values are the current plan (not versioned) so budget-versus-actual chips are not shown, only the actuals; the restricted finance summary (`dashboard.finance_readers`) keeps its rule and shows no chip to a reader who does not see amounts.
- No migration, no new permission, no new setting. Additive optional query parameter and contract label.

## Not changed
Security and permission logic, the `cmp` URL handling, saved views, share links, the 2 s budgets of the dashboard (the earlier read of the ops endpoint is only made when `cmp` is on).

## Tests (planned with the build)
Web: chips on a table row, a list header and the map header, none when the earlier figure is missing, none when the option is off. API: `GET /dashboard/ops?ref_date` equals the live result for today, differs after a later version is approved, and keeps the region scope.

## Rollout
- Applies to: the PMO and every tab that shows these cards, when `all_cards` is on and a period is chosen. Off by default.
- Does not apply: the Ops comparison card (`ops_compare`, item 10) keeps its own comparison; budget-versus-plan chips; records removed after the date.

## Build order and state
1. Tables and list totals (built): regions table (sites, each status, late, progress, health), streams table (each count), SLA totals (on time, at risk, late), issues (open, sites with an open issue), delay (total late working days). Chip from the earlier response matched by region id or stream code; none when the row or figure is missing. The bar charts (issues by owner, delay by party, SLA by stage) show no per-bar chip; their header totals do.
2. Map header counts and the optional per-site marker.
3. Finance and ops cards with the optional `ref_date` of `GET /dashboard/ops`.

## Follow-up recorded here (not part of this feature)
- `dash_sec_delay` (about 340 ms of a 1.3 s dash_overview call on 1000 sites, measured in CI run 46568585092 of PR #1401): its per-row correlated sub-selects (suspension, delay period, proposed period) over one row per late task and late working day. No plan evidence yet (the full-plan diagnostic did not start a CI run), so no rewrite was made. Low priority after migration 1360 (the export is at about half of its budget). A fix needs identical delay attribution figures, proved by a same-output test.

## Step 3 as built (contract 0.15.1800, no migration)
- `GET /dashboard/ops?ref_date=YYYY-MM-DD` (a day that is today or later, or no value, changes nothing). The answer echoes `ref_date`.
- Rebuilt for the day: `invoices_due` and the `finance` invoices and advances (latest approved version with `approved_at` before the end of the day, ages against the day), `stale_open` (latest approved version, idle since its approval day), `warehouse_pending` (total and ages only: a version that existed that day and was not yet approved or voided; the split by state is not kept, so `by_state` is empty), `changes_meetings.changes` (request date on or before the day; approved only when the approval date is on or before it).
- Not rebuilt: records hard-deleted or moved to another region after the day, plan and budget values, a change request rejected or applied after the day (counted only while it is requested or approved now), the meeting actions part. Other sections ignore `ref_date`.
- Page: with a period chosen and the option all_cards on, the page reads the ops endpoint a second time for the earlier day and shows the change chip on the invoice open and overdue counts, the pending warehouse total, the stale risk and issue counts, the pending and approved change requests and the finance advances total, approved and disbursed. Off, or no period: no second read, no chip. A reader without finance amounts gets no finance chip.
- Tests: web `dashboardComparePlacesOps.test.tsx`; API `dashboard-ops-asof.test.ts` (day handling). A database test of the as-of SQL is left to CI.

## Step 2b as built (contract 0.15.1801, migration 1801)
- Reuse check: the dashboard rule for "milestone done on a date" lives in dash_core (`_dms` facts, dated facts or the snapshot of that day) and is read today only through `dash_drill_sites`, which takes one milestone and runs the whole engine each time. Calling it once per milestone and date was too slow, and changing it was not allowed. So one new read function, `dash_milestones_done(date)`, builds the same facts with the same calls and returns every (site, code) done and not cancelled. `dash_core`, `dash_drill_sites` and the dashboard are untouched.
- `GET /dashboard/site-map?ref_date=` compares today with that day (two calls) and gives each item `reached_since` (milestone codes reached after the day) and the answer `ref_date`. No value or today: `reached_since` is empty. A future or invalid day: 422.
- Page: with a period chosen and all_cards on, the map reads it with the earlier day, adds the milestone names to the hover text of a site, a count chip in the legend, and a `data-since` mark on the table row. Points and lights stay the live state.
- Rights: the function is SECURITY DEFINER like `dash_drill_sites`, uses `dash_actor_scope()` (the caller's dashboard.view regions), owner pmis_definer, EXECUTE revoked from PUBLIC and granted to pmis_app in the migration, as in migration 0119. No table, policy, role or permission key.
