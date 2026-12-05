# Dashboard card registry (N-025, N-055)

`Dashboard.tsx` (then 2,860 lines, 3,111 on main when merged) is split by a pure move. Behaviour, markup and tests are unchanged.

- `pages/dashboardShared.tsx`: the helpers and small components that sat at module level.
- `pages/dashboardCtx.tsx`: `useDashCtx()`, the page's data and handlers (the former locals). It also holds the load-error view as `errorView`.
- `pages/dashboardCards1..3.tsx`: one function per card, each taking the context.
- `pages/dashboardCards4.tsx`: the cards main added after the split was cut (pinned cards, activity calendar, hub cards, KPI disciplines, warehouse stock, invoices, warehouse and stale lists).
- `pages/dashboardCards.tsx`: `dashboardCards(ctx)`, the registry of the the cards by code, in the order the screen lists them. A new card is one function plus one registry line.
- `pages/Dashboard.tsx`: layout, tabs and the card order only (about 390 lines).

No migration, no endpoint, no setting, no text change. Checked by the existing dashboard web tests (21 files).

## Card `slips` (biggest slips, SC-18)

Registry code `slips`, rendered by `pages/dashboardSlips.tsx` from `GET /dashboard/slips` (see the dashboard slips spec). A table of the milestones behind their baseline: site, region, milestone, baseline, actual (or Open), slip in days, largest first, with a hover hint and the shown-of-total line. It is listed in the Settings card catalogue (migration 7203) and is OFF by default: a tab shows it only when its layout lists it (`DEFAULT_OFF_CARDS` in `pages/dashboardLayout.ts`). No new setting, role or grant.

## Card `burnup` (RFI and On-Air against baseline, OV-10 and SC-08)

Registry code `burnup`, rendered by `pages/dashboardBurnup.tsx` from `GET /dashboard/burnup` (migration 7204, function `dash_burnup`). One chart per milestone (RFI and On-Air; `?milestone=CODE` gives one milestone for SC-08): cumulative sites by week, baseline dashed, achieved solid (stops at the reference week), forecast dotted, with the summary line (done of applicable, remaining, rate, ECD). Rules of B-11: weeks start on Monday; rate = achievements in the last 56 days divided by 8; ECD = reference week + ceil(remaining / rate) weeks; no rate means no forecast line and no ECD. The 6-week velocity of DF-04 is not used here: B-11 and OV-10 state 8 weeks, and the rate window is returned as `rate_weeks`. Catalogue entry in migration 7205, OFF by default. No new setting, role or grant.

## Card `checkpoints` (detailed checkpoints, SC-13)

Registry code `checkpoints`, rendered by `pages/dashboardCheckpoints.tsx` from the pipeline the dashboard already loads (no endpoint). One row per applicable pipeline milestone: Applicable, Done, In work, Waiting, Blocked, % done, each header with a hover hint, the step name linking to the sites at it. Applicable = Done + In work + Waiting + Blocked (DB-01). Mapping to the spec words: Done = approved; Pending (due) and Not due are shown as In work and Waiting (the pipeline splits a step by its gate); Blocked shows "n/a" where blocked history was not kept. The CW 12 / TE 22 / Post-HOTO 3 step lists of D67 follow the workspace's pipeline milestones. Catalogue entry in migration 7206, OFF by default. No new setting, role or grant.

## Card `throughput` (weekly throughput, SC-09)

Registry code `throughput`, rendered by `pages/dashboardThroughput.tsx` from `GET /dashboard/throughput` (migration 7207, function `dash_throughput`; `?weeks=` 2 to 26, default 12). One small bar chart per milestone except Site Release: sites that achieved the milestone in each Monday-start week, the current week drawn paler (partial), with the period total and the current-week count. Catalogue entry in migration 7208, OFF by default. No new setting, role or grant.

## Card `waiting` (where sites wait, SC-21)

Registry code `waiting`, rendered by `pages/dashboardWaiting.tsx` from `GET /dashboard/waiting` (migration 7209, function `dash_waiting`). One row per next milestone (the first open milestone of each site, counted once): Sites, Waiting (gate not open), In work (gate open, not blocked), Blocked, Older than 30 d (calendar days since the site's previous milestone was achieved; a site with none has no age), Behind baseline, Open issues (null and shown "n/a" without `issues.view`, inside the issues scope). The gate name is the hover hint on the milestone (GATE_HINT). Catalogue entry in migration 7210, OFF by default. No new setting, role or grant.

## Card `whunits` (WH complete units, PX-07)

Registry code `whunits`, rendered by `pages/dashboardWhUnits.tsx` from `GET /dashboard/wh-units` (migration 7211, function `dash_wh_units`; catalogue entry in 7212). One row per need unit and group (Cambium Sector and Intracom Sector separate): Need, Dispatched, Remaining, Available, Shortfall. Project-wide: no filter is read. Needs the dashboard and warehouse view grants; the caller's regions still apply inside the database. Off by default. Shortfall is the rules.md section 7 assumption (Remaining minus Available, never below zero).

## Cards `partners` and `partnerbars` (SC-26, SC-27)

Registry codes `partners` and `partnerbars`, rendered by `pages/dashboardPartners.tsx` from `GET /dashboard/partners` (migration 7213, function `dash_partners`; catalogue entries in 7214). `partners`: one row per contractor (stream CW) or vendor (stream TE): Sites, Prime done/applicable (last milestone of the stream), Progress, On time, Open work, Behind baseline, Open issues (n/a without issues.view). `partnerbars`: the six partners with most sites, % done per milestone with a tick at the share planned by today. The partner of a site is the external party with the most tasks on it, per stream. Same dashboard access and filters. Off by default. Also built: sub done/applicable (CW Completion or TE Completion), prime = Site RFI or On-Air, median full CW (PR or PO / WO to CW PAC), median MOS to On-Air, snags at PAC (Snags Found of B13 or D16).

## Card `exceptions` (Exceptions and Alerts, PX-06, DB-05)

Registry code `exceptions`, rendered by `pages/dashboardExceptions.tsx` from `GET /dashboard/exceptions` (contract 0.15.7215; the catalogue entry is migration 7215; no table). Area, Indicator, Base, Count and % of Base, exceptions only (a row with a zero count is not listed), each indicator linking to the list behind its count. Rows: Sites On Hold and Cancelled (base: active sites), Issues open and open more than 30 days, Permits expiring within 30 days and expired (base: approved dated permits), Contracts expiring within 30 days (needs the contractors view), and the data quality count (shown only while the data quality check is switched on in Settings, Data, Quality; base: active sites). The 30 day windows are the spec rule (D66) and are returned in `rules`. The caller's own regions apply to sites, issues and permits; the dashboard view is required. Off by default. No new permission key, setting or grant.
Not built: a Settings screen to change the two 30 day windows (they are spec constants today).

## Card `slastats` (SLA statistics, DB-10, G-D11)

Registry code `slastats` (the existing `sla` card is the SLA adherence summary and is unchanged), rendered by `pages/dashboardSla.tsx` from `GET /dashboard/sla` (contract 0.15.7216; catalogue entry in migration 7216; no table). Three blocks, per step (task code), per contractor (the task's external party) and per region. Each row: Count of completed SLA clocks (approved tasks with elapsed working days and a rule maximum), Avg, median, P85, P90 and max working days, Within Max % (colour green from 90 %, amber from 70 %, red below; the limits are returned in `rules`), Over Max, and the open tasks already past their due date. Working days are the stored `sla_elapsed_wd`, so the figures match the task SLA (rules.md section 3). The caller's own regions apply; the contractor block needs the contractors view. Off by default. No new permission key, setting or grant.
Not built: a Settings screen for the 90 and 70 limits (spec constants today); the "Delay by party" view of DB-10 is the delay attribution of PX-02.
