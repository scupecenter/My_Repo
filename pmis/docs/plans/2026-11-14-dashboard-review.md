# Dashboard review: Workspace versus the legacy dashboard

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- Date: 2026-11-14
- Reference repository: /home/agent/my_repo/pmis (commit 4e4aa39)
- Legacy reference: /home/agent/my_repo/pmis/docs/reference/legacy-dashboard/src/app.js (1461 lines, matching the built file GSDN_Dashboard.html after comparison)
- Review scope: read-only. No code file was modified, and no change operation was performed on approvals, milestones, service-level agreements (SLAs), or the Master export.
- Specification reference: /home/agent/my_repo/pmis/docs/spec/dashboard-kpis.md (identifiers OV-*, SC-*, PX-*, DF-*, and G-D01 to G-D20)

---

## 1) Gap table: the legacy dashboard versus the system

Statuses: present, partial, missing.

| # | Item in the legacy dashboard | What is in the system | Status | Reference |
|---|---|---|---|---|
| 1 | Site map (pageOverview) | SiteMap component with a standalone endpoint GET /dashboard/site-map at contract version 0.14.5 | Present | apps/web/src/pages/Dashboard.tsx line 287; apps/web/src/components/SiteMap.tsx; apps/api/src/dashboard/dashboard.controller.ts |
| 2 | Progress indicator bar with the plan and the SPI indicator | A progress card containing the actual and planned values and SPI | Present | Dashboard.tsx, progress KPI section |
| 3 | Dual S-curve for RFI and On-Air with forecast | There is no S-curve in Dashboard.tsx; the progress_snapshots table stores actual_pct and planned_pct for each region and for the project | Missing (data available) | db/sql/058_p2_dashboard.sql; docs/spec/dashboard-kpis.md |
| 4 | Activity bars with a plan marker | The Project Status card shows weight and progress without a plan marker | Partial | Dashboard.tsx, Project Status section; owner-answers-2026-11-04.md (the eight activity weights) |
| 5 | Site-status stacking | Site-status ring (sites status ring) | Partial | Dashboard.tsx |
| 6 | On-Air indicator | Present | Present | Dashboard.tsx |
| 7 | Final Closure indicator | Present with CW and TE and the oldest age; not_due is separated in dash_sec_closure | Present | Dashboard.tsx, dash-kpi-closure (line 332); db/sql/045_dashboard_owner_answers.sql |
| 8 | Milestone pipeline with navigation to sites | Pipeline component with variants A and B; clicking navigates to sites by stage_code | Present | apps/web/src/components/Pipeline.tsx; Dashboard.tsx line 341 |
| 9 | Overall health indicator | The health measure and its components; thresholds from dashboard.health_bands | Present | Dashboard.tsx line 378; db/sql/038_dashboard.sql |
| 10 | Risks in a 5x5 matrix (riskMatrix) | There is no matrix in the dashboard; the Risk Register has the probability and impact fields | Missing | db/sql/024_registers_catalog.sql |
| 11 | Guidance-ranked decisions (decisions) with weights: overrun of 3 or more, issue owners, risks 2.2, comments 1.2, stoppage of 30 days or more, data quality 1.1 | There is no decision ranking; there is a top-late list and issue and gate segments | Missing | Dashboard.tsx; dashboard.service.ts |
| 12 | Data-quality panel (dqPanel) | No data-quality section was found in Dashboard.tsx | Missing (unconfirmed from the part examined) | Dashboard.tsx |
| 13 | Swap and relocation table | No counterpart was found in the dashboard; the swap registers must be checked before a final judgement | Missing (unconfirmed) | No reference in the files examined |
| 14 | Site dismantling (dismantle) | A DISMANTLE filter in stream; and a dismantle register in the register pattern | Partial | db/sql/024_registers_catalog.sql; dashboard.service.ts |
| 15 | Throughput and weekly figures (throughput and weekly) | There is no Burn-up or Burndown chart; weekly saving exists in dash_snapshot_runs with types weekly and month_end | Partial | db/sql/058_p2_dashboard.sql |
| 16 | Milestone aggregation (msAgg) and the milestones tab | There is no milestones section in the dashboard; there are insights endpoints for time in state and the report set | Partial | apps/api/src/insights/insights.controller.ts |
| 17 | Timeline for each site with baseline and variance (siteView) | There is no baseline timeline on the site page (searching for "baseline" in pages/Site.tsx returned no result) | Missing | apps/web/src/pages/Site.tsx |
| 18 | Completion constraints (tabConstraints) | The gates section with blocking reasons | Partial | Dashboard.tsx, gates section |
| 19 | Partners and contractors (tabPartners) | The regions table shows late items by region only; contractor reports go no further than completeness and mismatch | Partial | apps/api/src/contractors/contractors.controller.ts |
| 20 | Service-level agreement statistics (slaStats) with median and P85 | dash_sec_sla returns counts only, without median or P85 | Partial | db/sql/058_p2_dashboard.sql |
| 21 | Filters: milestone, batch, scenario, region, cluster, type, owner, contractor, vendor | Available: region, cluster, scenario, stream, view (CW, TE, or OM), ref_date. Missing: milestone, batch, type, owner | Partial | apps/api/src/dashboard/dashboard.service.ts (dashboardParams) |
| 22 | Printing (printSheet) | xlsx and csv export exist; printing is unconfirmed | Partial | apps/api/src/dashboard/dashboard.service.ts (export) |
| 23 | RSL match with the 3 dB limit in the legacy dashboard | Specification DF-15 states 2 dB | Partial (conflict needing a decision) | docs/spec/dashboard-kpis.md |
| 24 | Delivery forecast at an 8-week velocity in the legacy dashboard | Specification DF-04 uses 6 weeks including zeros | Partial (conflict needing a decision) | docs/spec/dashboard-kpis.md |

### What has closed since the last specification
The specification docs/spec/dashboard-kpis.md records most of the gaps. Closed after it: the map (OV-12), the not_due handling in Final Closure, the view filter, the delay-analysis periods, the health indicator, and saving snapshots on Thursday (D186 and migration 058 with dashboard.snapshot_weekday = 4). Before the review, snapshots were saved on Sunday.

### Gaps needing further verification
- The number of saved snapshots and their actual dates: requires a database query.
- Whether the home-page snapshot (snapshot headline) shows the view filter; this was not verified.
- Project Status activity plan values: whether they are shown in the interface; this was not verified.
- Risk-matrix thresholds: whether they are in a setting (Setting); this was not verified.
- The rollback-count field in cutover details; unconfirmed.

---

## 2) Assessment of splitting into three tabs

The idea works, and most of its data exists in the current endpoints without building new APIs. The basic condition is that all requests pass through the same permission check (access.requireRegions('dashboard','view')), so a user sees only their regions and modules.

### Tab A: PMO and management (read-only)
- Content: overall completion indicators, the health indicator and its components, the milestone pipeline, the S-curve (from progress_snapshots), the regions table, gates, an issues summary, Project Status, Final Closure.
- Reused endpoints: GET /dashboard (without view), GET /project-status, GET /project-status/snapshots.
- Permission: the management role is read-only per owner-answers-2026-11-04.md, and no edit button is shown in it.

### Tab B: CW contractor follow-up
- Content: sites linked to the contractor, CW Final Closure with the oldest age, late items, pending issues, pending approvals and their ages, and whose court the ball is in.
- Reused endpoints: GET /dashboard?view=CW, insights reports (time-in-state and workload), and GET /tasks/:id/blocked-by for blocking detail.
- Permission: a user who sees CW only, limited to their regions through B3.

### Tab C: TE installation follow-up
- Content: installation progress, On-Air fields (MOP windows, cutover date, and outage duration), the DF cutover result, RSL measurement, late items by vendor.
- Reused endpoints: GET /dashboard?view=TE, ON-AIR Cutover template data (050_templates_streams_master.sql), and RSL measurement (026_as_built.sql).
- Permission: a user who sees TE only, limited to their regions through B3.

### Default tab by role
- Management or PMO: Tab A.
- CW team only (per teams in me/profile.service.ts): Tab B.
- TE team only: Tab C.
- Anyone with more than one team: the last tab the user used, and if there is none, Tab A.
- If the user has no enabled team, the whole tab is hidden and only the general summary for the permitted region is shown.

### Implementation notes
- The presence of view in the current endpoints means Tabs B and C already filter, but it must be verified that the home-page snapshot respects view.
- The Master export and the decision log are not moved to any tab; they stay on the current page.

---

## 3) Improvement proposals

| # | Proposal | Data available? | Size | Layer (API or Web) | Note |
|---|---|---|---|---|---|
| 1 | Burn-up and Burndown from the weekly snapshots | Yes, provided the number of snapshots and their dates are verified | M | API + Web | Needs snapshot-count verification before building |
| 2 | S-curve (actual versus planned) | Yes, from progress_snapshots and baseline_entries | S | Web (and the data exists in GET /dashboard) | Almost complete reuse |
| 3 | Kanban board of sites by milestone (read-only) | Yes | M | API + Web | Does not change any milestone |
| 4 | Kanban board of tasks by approval status; dragging only opens the existing action | Yes, task statuses are known | M | Web | Dragging does not execute a transition, it opens the current action |
| 5 | Read-only Gantt chart with a baseline | Partial: baseline_entries is available, and task dates need verification | L | API + Web | The largest in size |
| 6 | Age of pending approvals | Yes, from the time-in-state report | S | API (reuse) + Web | Quick to build |
| 7 | Whose court the ball is in (Ball-in-court) | Partial: requires mapping statuses to L1 (Data Entry) and L2 (Reviewer and Approver) | M | API + Web | Needs a clear classification rule |
| 8 | Late items by region and contractor | Yes, from the regions table and late tasks | S | Web | A display addition, not new data |
| 9 | Delay attribution | Partial: there is a draft in Dashboard.tsx and rules in owner-answers-2026-11-04.md | M | Web | Needs agreement on the attribution categories |
| 10 | Read-only milestone forecast | Partial: 6-week velocity (DF-04) and its conflict with 8 weeks in the legacy dashboard | M | API + Web | Needs a decision on the velocity window first |

### Additional proposals from the gaps
- A 5x5 risk matrix (probability and impact data exists in the register).
- Decision ranking with the legacy weights, read-only and changing no status.
- A data-quality panel, if its presence in the legacy dashboard and absence from the system are confirmed.
- The site timeline with baseline and variance on the site page.

---

## 4) Top 8 to build first

The order is based on data being ready, existing endpoints being reused, and size being small or medium, with what directly serves role needs coming first.

1. Split the dashboard into three tabs with a default tab by role, using the existing GET /dashboard?view=CW and view=TE. Size M.
2. Age of pending approvals from the existing time-in-state report. Size S.
3. Late items by region and contractor, from the existing regions table. Size S.
4. S-curve from progress_snapshots and baseline_entries without a new API. Size S.
5. Whose court the ball is in, after fixing the mapping rule between statuses and levels L1 and L2. Size M.
6. Task Kanban by approval status, read-only with only the current action opened. Size M.
7. Burn-up and Burndown from the weekly snapshots, after verifying the snapshot count. Size M.
8. Read-only site Kanban by milestone. Size M.

---

## 5) Open points needing a decision

- The actual number of saved snapshots and their dates (requires a database query).
- RSL limit conflict: 2 dB in the specification (DF-15) versus 3 dB in the legacy dashboard.
- Forecast velocity-window conflict: 6 weeks including zeros in the specification (DF-04) versus 8 weeks in the legacy dashboard.
- The rollback-count field in the cutover, and whether it exists.
- Risk-matrix thresholds, and whether they are stored in a setting.
- Whether Project Status activity plan values are shown in the interface.
- Whether the home-page snapshot respects the view filter.

---

## Note on memory

The preference for writing this report in Modern Standard Arabic comes from the user's saved memory; it is information about the way of working, not a new assignment. Nothing else from memory was used in this report.

## 6) Review of the uploaded dashboard file (2026-11-14)

- Uploaded file: /mnt/user-data/uploads/9809505c-GSDN_Dashboard.html (1,209,534 bytes, 1985 lines).
- Repository reference: /home/agent/my_repo/pmis/docs/reference/legacy-dashboard/GSDN_Dashboard.html (1,209,549 bytes, 1985 lines).
- Review scope: read-only. No code file was modified, and no commit or push was performed.

### A) Differences between the two files

The two files match in line count, section identifiers (id), function names, indicator and chart titles, and filters. The cmp command shows a difference at line 526, and diff shows only three differing lines:

| Line | Reference (repository) | Uploaded | Effect |
|---|---|---|---|
| 526 | The esc function also escapes the single quote (`'` to `&#39;`) | The esc function does not escape the single quote | Slight regression; affects only attributes surrounded by single quotes |
| 1289 | `top: ${mode(...)}` without escaping | The output is wrapped in esc | Improvement: the most frequent issue text is now escaped |
| 1309 | `${esc(d.d)}` in the decisions-card detail text | `${d.d}` without escaping | Significant regression: if the site text contains HTML tags they are inserted as-is (injection risk) |

The uploaded file adds no new section, indicator, chart, or filter. All three changes are inside the escaping logic.

### B) Gap table for elements present in the uploaded file

Statuses: present, partial, missing. Paths refer to the actual code in /home/agent/wt/plan/pmis.

| Item | In the uploaded file | In the system | Status | Note |
|---|---|---|---|---|
| esc escaping function | Yes (three behaviour variants) | Not ported: the React interface escapes text automatically | Present (alternative) | apps/web/src/pages/Dashboard.tsx; no dangerouslySetInnerHTML was found in it |
| Decisions card with Act now and Watch tags | Yes | Neither tag exists in apps/web/src | Missing | Item 11 in the first table |
| Data-quality panel (dqPanel from the Data Quality sheet) | Yes, a "Data quality" card | Not in Dashboard.tsx; the ten dash_sec_* sections (closure, delay, gates, health, issues, milestones, regions, sla, status, streams) do not include it | Missing | Confirmation of item 12 |
| Swap and relocation by scenario | Yes, a table by delivery scenario | Only a scenario filter in Dashboard.tsx (line 230) and dashboard.service.ts (SCENARIOS includes hot_swap, cold_swap, and relocation); there is no grouping by scenario in db/sql/038, db/sql/045, or db/sql/058 | Partial | Correction to item 13: the data exists as a filter, and the table itself is missing |
| 5x5 risk matrix (riskMatrix) | Yes | There is no riskMatrix or matrix in the interface; there is no risk query in the dashboard SQL | Missing | Confirmation of item 10 |
| Mean and P85 for SLA agreements (slaStats) | Yes | dash_sec_sla returns counts; there is no median or p85 in the code | Partial | Confirmation of item 20 |
| Milestone aggregation (msAgg) | Yes | dash_sec_milestones exists in db/sql/058 and Dashboard.tsx shows the milestones | Partial | Confirmation of item 16 |
| On-screen print page (printSheet, A4 landscape) | Yes | There is no on-screen print page and no window.print in apps/web/src; the xlsx export sets the page up for printing (landscape, fitToWidth, 9 = A4) in apps/api/src/dashboard/dashboard.service.ts line 361 | Partial | Correction to item 22: paper printing exists only through the Excel file |

### C) Corrections to earlier items

- Item 12 (data-quality panel): confirmed present in the legacy reference and absent from the system. The status is now missing, and no longer unconfirmed.
- Item 13 (swap and relocation): the status is corrected from "missing" to "partial", because the scenario filter exists. Only the aggregation table is missing.
- Item 10 (risk matrix): confirmed missing.
- Item 22 (printing): corrected from "unconfirmed" to "partial", because paper printing is done through the print-configured Excel file, and the on-screen printed page is missing.
- Item 20 (SLA): confirmed that the system returns counts only, without median or P85.
- A new item that was not in the first table: the escaping regression in the legacy reference (line 1309) does not apply to the system because it is React, and needs no porting. The uploaded line is not ported as-is.

### D) Effect on the top-8 list

The order of the eight does not change. It is proposed to add two small items to the next batch after item 8:
1. A data-quality panel from the Data Quality sheet (size S, needs a decision on the data source in the system).
2. Swap-and-relocation grouping by scenario on top of the existing scenario filter (size S).

### E) Items needing a decision or further verification

- Whether the "Act now / Watch" item is ported to the system or dropped in favour of the decision ranking in item 11.
- The data-quality data source in the system: whether an equivalent sheet or table exists.
- Risk-matrix thresholds: whether they are stored in a setting.
