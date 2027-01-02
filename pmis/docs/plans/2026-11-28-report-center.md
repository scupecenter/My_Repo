# Report Center

One place to find a report, set its parameters, look at it, print it, send it by email and schedule it, with the same A4 layout everywhere (ADR 0016).
The build lands in pieces; this document records the pieces built in contract 0.15.10810 (migration 10810).

Additive migrations only; no permission widened; a report never shows more than the register screen shows the caller. A ready report reads
through `RegistersService.listRecords`, so the view grant, regions and row rules are the register screen's own. Every run is stamped with the
time its rows were read (as of). One run reads at most 5000 rows; `truncated` says when more exist.

## Ready report library and run API (contract 0.15.10810, no migration for the library itself)

Twelve ready reports in code (`apps/api/src/reports/report-catalogue.ts`), not a table: nine read a register, one is the ranking, one is the site portfolio and one is the PMO metrics (below). The page also searches the catalogue by name or key.
`GET /reports/ready` lists the reports the caller may run, grouped (Projects, Procurement, Quality and issues, Risks and permits, Warehouse,
Finance, Tools and equipment); a report whose register the caller cannot view in any region is left out. `GET /reports/library` is the
folder-and-tag organisation of the library, not this catalogue. `POST /reports/ready/{key}/run` runs one report with region, period and grouping
options and returns columns, rows, groups, totals, a chart series and an as-of stamp with freshness `live`. Voided records are left out.
The columns are the four built-in ones (site, region, state, created) then the register's list columns (active, shown in the list, at most 12);
number columns total. Unknown key is 404, a bad body 422, a caller with no grant on the register 403.

## Page (contract 0.15.10810, web only)

Route `/reports/center`, linked from the report builder page. Pick a ready report (grouped by area), set period and grouping, press View.
Display modes: table, cards, grouped with totals, chart. Each run shows its as-of stamp. Actions: View, Download (CSV of the rows on screen,
as-of line first), Print (the A4 sheet from #618). Download and print follow the admin export lock. EN and AR (RTL), tooltips and aria-labels.
No nav-menu entry (the menu catalogue is a migration list).

## Join between two sources (contract 0.15.10810, no migration)

Run option `join` = `{source, left, right, type}`. `source` is another ready report key that reads a register (not the ranking, not the same
report). The right side is read exactly like a report run, under the caller's own grants, regions and row rules, with the same region and period;
the left side likewise. Rows are matched in memory on the `left` column of this report and the `right` column of the source (equal text ignoring
case and surrounding spaces; an empty key never matches). `type` `left` (default) keeps every row of this report, `inner` keeps matches only;
a row with several matches repeats. Right columns are added after the left ones as `r_<code>` with the label `<source title>: <column label>`;
the row cap (5000) caps the result and `truncated` says so. Groups, totals and the chart are computed again from the joined rows. A missing key
column, the same source or the ranking is 422. The join is also accepted in saved design options. Nothing is joined in the database, so no row
the caller could not see on a register screen can appear. Not included: more than one join, joins on several columns, `src_<register>` sources
(the data source catalogue is a later step; until then a join source is another ready report).

## Saved designs (contract 0.15.10810, migration 10810)

A design is a named set of options for one report: the display (table, cards, groups, chart), the period, the grouping and the join.
Table `report_designs` (door table, RLS on, read and written only through `report_design_list`, `report_design_save`, `report_design_remove`;
removing hides, data reset keeps). Private to its owner; `shared` lists it to every signed-in user, read only. Only the owner changes or hides it.
At most 30 per owner, options up to 8000 bytes, validated by the same schema as a run. A design holds no rows and no figures, so opening a shared
design never widens what its reader sees: the run still reads under the reader's own access. The page has a Saved designs panel (save, update,
open, remove, a share box), with a hover hint, EN and AR. Not included: designs for the builder (`/reports`), which has its own saved views;
calculated columns and colour rules as design options (they arrive with their own step and join the schema then).

## Step 6: contractor and company ranking (contract 0.15.10810, no migration)

The first ready report (`contractor_ranking`, group Projects). It is not a register read: it asks the scoring engine of K5
(`CompanyScoreService.ranking`) for the same numbers as the Companies ranking and the dashboard scorecard, so the three never disagree. No factor
is typed in the Report Center and no scoring rule lives here: the weights, bound and ceilings are the K5 settings. Columns: rank, company, score,
band, each factor with its weight in the header, and the manual adjustment. A company with no data has no rank and no score and sits last.
Grouping is by band: Strong 80 to 100, Fair 60 to 79, Weak 0 to 59, No data. It needs the contractors view (the library hides it otherwise).
The as-of stamp is the time of the read. Region, period and company options do not apply. The row cap (5000) applies.

## Linkage: PMO, the PMIS layer, projects and sites (contract 0.15.10810)

The Report Center is the PMO Intelligence Center surface. It defines no metric of its own: the `pmo_metrics` report
(group Projects) consumes the one PMO metrics engine — the metrics dictionary (`pmo_metrics_json` for the definitions,
`pmo_metric_value` for every figure, with its formula, inputs and coverage) — so this page, the PMO dashboard and the
OData datasets report the same numbers from the single source. The report is offered only once that engine has landed
(the library hides it and a run answers 422 until then); it needs the dashboard view right, and region and period
(as-of date) apply. The `site_portfolio` report (group Projects) reads the PMIS layer itself: one row per site the
caller may see on the dashboard (dashboard view right and its regions), with phase, type, delivery batch and overall
status; region and period (last update) apply. Register reports carry the site of every row (`site_code`) and group by
it, so projects and sites are reachable from every report. Settings > Reports, schedules, alerts and delivery are
separate carriers that reuse this run and options schema; no public report link and no drag-drop designer are built
(ADR 0016 section 7: signed embed and a settings panel, recipients restricted to report readers).

## Not in this build

Send by email and the delivery log, schedules, the PDF/Word/Excel/picture formats, Settings > Reports (logo, header, formats per role, row
limit, hidden reports, delivery log retention), alerts, calculated columns and colour rules, the data source catalogue (`src_<register>`).
They follow in later steps and reuse the run and the options schema built here.

---

## Historical design spec (re-landed in #2086)

# Report Center (spec)

Status: spec for the draft PR chain below. Scope: the four-item Report Center, the server PDF engine option B, the company ranking as the first ready report, and the later sections of this file (drill-down, formats, alert me, calculated columns and colours, saved designs, data sources). Not built: drag-and-drop placement of columns on a canvas, joins between two sources, public share links, external BI, AI.

Status on main (re-landed 2026-12-03 as spec only; restacked 2026-12-16): the draft PRs of the chain were closed without merging, and Report Center code has since landed on main through later carriers (the `reports` API module exists). This file is kept as the historical design spec: treat the sections that say "built" as intended design and verify any behaviour against current main, not against this spec.

## Goal
Management asks for a report on contractors, sites, procurement, warehouse, issues or equipment. The user picks a ready report, picks region, company and period, and gets it on screen or as a file or by mail, with one click. Everything is read from the live records, nothing is typed in.

## What exists and is reused (nothing is duplicated)
| Need | Existing mechanism |
|---|---|
| Saved, shareable report definition | saved views (`register-<key>`) and the report builder, #574 |
| Run to a file | `POST /exports/master` with `view` (xlsx), same export grant, regions, field rules and the `disable_export` lock |
| Schedule and mail | `PUT /exports/schedules` with `spec.view`, mail kind `export_ready`, `mail_outbox` (retry, dead letter), #568 and #574 |
| A4 print | `PrintSheet` and `PrintButton`, #618 |
| Toasts, Settings screens, audit, EN/AR | existing |

## Chain (each a draft PR, in this order; every one stacks on the one before)
1. **Library and run (R2).** `report_definitions` is code, not a table: a catalogue of ready reports (key, title EN/AR, group, source, default columns, parameters). First set: Contractor ranking (later), SLA and delay, Materials stock, Issues, Equipment calibration, Procurement status. `GET /reports/library` (hidden reports and unreadable sources left out), `POST /reports/{key}/run` returns rows, optional groups with sub-totals, and chart series as JSON. Parameters: region, company, period (from, to). Every run reads through the same list services and grants as the screens (no new read path, no join the caller could not make on screen).
2. **Report page.** `/reports` becomes the Report Center: library with search and groups, parameter bar, display modes (table, cards, grouped with totals, chart), actions with labels: View, Download, Print, Send by email. Print uses `PrintSheet`.
3. **PDF engine, option B (Chromium on the server).** The report page is rendered by headless Chromium to A4 PDF, Arabic and RTL kept, so the PDF mailed equals the printed one. Chromium runs in its own limited process: no network except the app itself, a timeout, a memory limit, one job at a time, the page it opens is a signed one-use URL of a print route. The installer adds the package (about 300 MB; recorded in the installer docs). Without it the option stays hidden and print-to-PDF in the browser remains.
4. **Send and schedule.** Send by email (PDF, Excel or CSV) to system users only (no outside address); schedule daily, weekly, monthly; one copy per recipient built under that recipient's own grants; a delivery log (who, when, format, result, retry) kept for the retention period.
5. **Settings (short).** Settings > Reports: logo and header text, formats allowed per role, row limit, hide a ready report, retention of the delivery log. Changes need a reason and are audited, like other settings.
6. **Contractor ranking report.** The first library report. The scoring (factors, weights summing to 100, thresholds) is configured in Settings; see the open question below.

### Step 3 as built
`PdfService` starts the host's Chromium headless (`--print-to-pdf`) on a temporary HTML file in a throw-away profile folder: no network (content policy and unresolvable hosts), no script, 30 second limit, at most two at once. No npm dependency is added. The page footer (title and page number) uses CSS page margin boxes. `POST /reports/:key/pdf` is an `@ExportAction`, so `disable_export` applies. The HTML is bilingual (English and Arabic labels, Arabic title right to left). Installed by `tools/install/install-chromium.sh`; without it the route answers 503 and the browser print stays available. The same `renderHtml` is the entry point other features (the executive weekly pack) call.

### Step 4a as built (send and delivery log)
`POST /reports/:key/send` runs the report as the sender, saves the run as a snapshot (`report_deliveries`, with the as-of time and options) and one row per recipient (`report_delivery_recipients`, status queued, skipped or failed), then queues one plain text mail per recipient (kind `report_ready`) through `MailService.sendToUser`. The mail holds a link and no data, so a recipient opens the report under their own grants and regions and nothing is widened (the same rule as the scheduled export mail). Recipients are active system users, 1 to 20, no free address. The snapshot is readable by its sender and by a System Admin with Settings view. The tables are door tables with RLS, KEEP in the data reset, and the reset grant. Schedule (4b), Settings (logo, formats per role, row limit, hide, retention) and the company-contact schedule follow.

## Two more items (2026-11-28 15:34)
- **As of stamp and snapshot (extra 5).** Every run carries "as of" (date and time, Africa/Tripoli) and a data freshness note; each run is saved as a snapshot (parameters, row counts, the figures shown, the author) so a figure can be reproduced later. It reuses the delivery log table of step 4 (a run is a log row with a stored result), kept for the retention period. Lands with steps 1 and 4.
- **Scheduled reports to saved company contacts (automation item 7).** The recipients are the contacts saved on a company (Companies work, #620), an audience outside the system users. It is built as its own PR after step 4, and its send path stays OFF and unreachable until the external mail path is confirmed. Until then schedules go to system users only.

## Rules kept
Additive migrations only; no permission widened; a report never shows more than the screens show; no public links; recipients are system users only; hide, never delete; EN/AR RTL; tips and aria-labels; every PR has docs, tests (API and web), a Playwright EN/AR spec and an Arabic changelog entry in its body.

## Decisions
- The scoring engine (factors, weights, manual inputs, monthly snapshot) belongs to the Companies work (K-series, K2b and K5 to K8). This chain adds the ranking only as a ready report on top of it, and coordinates the interface with that work.
- This chain stacks on #574 (report builder) and #618 (print layout) and merges after them.

## Step 4b: schedule to system users (contract 0.15.602, migration 0896)

- Table `report_schedules` (hidden through `removed_at`, never deleted; RLS; KEEP in `data_reset_plan()`; `pmis_reset_owner` grant). One schedule: report key, options, 1 to 20 active system users, cadence daily, weekly (weekday) or monthly (day 1 to 28), at most 20 per person.
- Routes `GET/PUT /reports/schedules`, `DELETE /reports/schedules/:id`. A person sees and changes only their own schedules.
- The hourly job runs a due schedule as its owner through the send path of step 4a (link only, no data in the mail, recipients open the report under their own grants). It runs only while the switch `export.unattended` is ON and `disable_export` is off. The cadence reuses `export_schedule_next`. Every run is a delivery with its snapshot; an error is kept on the schedule.
- Web: schedule panel on the Report Center page, shared recipient picker, EN and AR. Nothing external: recipients are system users only.

## Step 5: Settings > Data > Reports (contract 0.15.603, migration 0897)

- One setting `reports.config` (no new table). Defaults equal today's behaviour, so nothing changes until a System Admin edits it.
- Logo on or off (the workspace logo of Settings > Identity, no new upload) and one header line in English and Arabic, shown in the report header and the PDF. Formats csv, pdf and email per role: a role not listed keeps all; the setting only narrows (PDF and email answer 403, the CSV button is hidden). Row limit 100 to 5000 (default 5000). Hidden reports leave the library and their run answers 404 (hide, never delete). Delivery log retention 30 to 3650 days (default 365): the log shows only that window and old rows stay in the table.
- `GET/PUT /settings/reports` (ETag, If-Match, a reason, audited `reports_config_update`; System Admin or an all-regions settings delegate). Everyone signed in reads it.
- Not in this step: the menu entry for the Report Center (needs the nav catalogue migration and its tests; it comes with the ranking report).

## Step 6: contractor and company ranking (contract 0.15.604, no migration)

- The first ready report (`contractor_ranking`, group Projects). It is not a register read: it asks the scoring engine of K5 (`CompanyScoreService.ranking`) for the same numbers as the Companies ranking and the dashboard scorecard, so the three never disagree. No factor is typed in the Report Center and no scoring rule lives here: the weights, bound and ceilings are the K5 settings.
- Columns: rank, company, score, band, each factor with its weight in the header, and the manual adjustment. A company with no data has no rank and no score and sits last. Grouping is by band: Strong 80 to 100, Fair 60 to 79, Weak 0 to 59, No data.
- It needs the contractors view (the library hides it otherwise). The as-of stamp is the time of the read, so a sent or scheduled copy keeps the figures as they were (step 4a snapshot).
- Region, period and company options do not apply. The row limit of Settings > Reports applies.
- This branch carries the K5 engine commits of #651 so it can build on it; after #651 merges they drop out of the diff.

## Drill-down (R5, contract 0.15.605, no migration)
`ReportRun.register` (optional) names the register the rows come from. Each row already carries `id`; in the table view the first cell links to `/registers/{register}/records/{id}`. The ranking report has no register, so it has no links. The record page applies its own grants, so nothing is widened.

## Formats (R7, contract 0.15.606, no migration)
`POST /reports/{key}/xlsx` gives an Excel workbook (sheets Rows and Groups, text cells that start with a formula sign written as text), `/docx` a Word document (HTML that Word opens, same content as the PDF), `/png` a PNG picture from the PDF engine (503 without it). Each runs the report like `/run`, follows the format setting (xlsx the csv one, docx and png the pdf one) and the admin export lock. The settings list of formats is unchanged. The web page shows Excel, Word and Picture buttons beside PDF, hidden by the same settings and disabled by the same lock.

## Alert me (R9, migration 0900, contract 0.15.607)
A schedule may carry `alert` = `{metric, op, value}`: `metric` is `count` (rows) or the code of a number column of the report, `op` is gt, gte, lt or lte. The hourly job runs the schedule on its cadence as its owner under the same switch (`export.unattended`) and lock (`disable_export`), runs the report, and sends it through the normal send path only when the total of the metric meets the condition; otherwise it records `last_alert_hit` false and `last_alert_value` and sends nothing. A metric the report does not have never fires. The alert is set through the existing `PUT /reports/schedules` (absent or null clears it); no new route, table, switch or job. The page adds a checkbox and three fields to the schedule form and shows the alert and the last check on each schedule. Hover hint on the checkbox, EN and AR.

## Calculated columns and colours (R4, contract 0.15.608, no migration)
Two run options. `calc` (up to 5): `{label_en, label_ar?, op, a, b}`, `op` add, sub, mul, div or pct (a as percent of b), `a` and `b` codes of number columns of the report. The run adds the columns `calc_1`..`calc_5` (kind number) to the rows, and to each group and the total (computed from the group and total figures of a and b, not by adding per row ratios). A divide by zero or a missing number gives an empty cell; an unknown operand skips that column. `colours` (up to 10): `{column, op, value, colour}`, `op` gt, gte, lt, lte or eq, `colour` red, amber or green; the first matching rule of a column paints a cell and the run lists the painted cells in `cell_colours` (row index, column, colour). Both are applied after the register read, so they only combine figures the reader already has and change no grant, region or row rule. The PDF, Word and Excel files paint the same cells. They are options of the existing routes, so send and schedule params carry them. The page has a Calculated columns and colours panel; the layout is kept per report in this browser (localStorage) and is not shared. Not included: a layout saved on the server and shared between people, colour by text value, a colour legend.

## Saved designs (R3, migration 0902, contract 0.15.609)
A design is a named set of options for one report: the display (table, cards, groups, chart), the period, the grouping, the calculated columns and the colour rules of R4. Table `report_designs` (door table, RLS on, read and written only through `report_design_list`, `report_design_save`, `report_design_remove`; removing hides, data reset keeps). Private to its owner; `shared` lists it to every signed-in user, read only. Only the owner changes or hides it. At most 30 per owner, options up to 8000 bytes, validated by the same schema as a run. A design holds no rows and no figures, so opening a shared design never widens what its reader sees: the run still reads under the reader's own access. The page has a Saved designs panel (save, update, open, remove, a share box), with a hover hint, EN and AR. The personal layout kept in the browser (R4) stays as the working copy; a design is the saved and shareable version. Not included: designs for the builder (`/reports`), which has its own saved views.

## Data source catalogue (R2, contract 0.15.610, no migration)
Besides the ready reports, the library lists every enabled, active register (kind register) the caller may view in at least one region as a source report with the key `src_<register_key>`, in the group Data sources, that has no ready report of its own. A source report shows the register's list columns after the four built-in ones, groups by state (the caller can change it) and opens as a table. It runs through the same register list service as a ready report, so grants, regions and row rules are the register screen's own; it works with the period and grouping options, the formats (CSV, PDF, Excel, Word, picture), send, schedules, alerts, calculated columns, colour rules, saved designs and drill-down. An unknown, disabled or unreadable register is 404 or absent. Not included: choosing columns outside the list columns, and joining two sources (the Report Builder at `/reports` covers column choice for a register).



## Alert me (R9, migration 1849, contract 0.15.607)


## Saved designs (R3, migration 1870, contract 0.15.609)


## Join between two sources (contract 0.15.611, no migration)
Run option `join` = `{source, left, right, type}`. `source` is another report key that reads a register (a `src_<register>` source or a ready report; not the ranking, not the same report). The right side is read exactly like a report run, under the caller's own grants, regions and row rules, with the same region and period; the left side likewise. Rows are matched in memory on the `left` column of this report and the `right` column of the source (equal text ignoring case and surrounding spaces; an empty key never matches). `type` `left` (default) keeps every row of this report, `inner` keeps matches only; a row with several matches repeats. Right columns are added after the left ones as `r_<code>` with the label `<source title>: <column label>`; the row limit of Settings > Reports caps the result and `truncated` says so. Groups, totals and the chart are computed again from the joined rows, then calculated columns and colour rules apply. A missing key column, the same source or the ranking is 422. The join is also accepted in schedule params and saved design options, so a schedule, a send, the PDF, Word, Excel and picture files and a saved design all carry it. Nothing is joined in the database, so no row the caller could not see on a register screen can appear. Not included: more than one join, joins on several columns.

## Canvas layout (contract 0.15.612, no migration)
Run option `canvas` = up to 40 `{code, width}` (`narrow`, `normal`, `wide`). It is applied last, after the join, calculated columns and colour rules, so any of those columns can be placed. It only chooses which columns are shown, their order and their width: rows keep every value, so a row still opens its record and groups and totals do not change. `ReportRun.columns` holds the placed columns and `available_columns` the full list, which the page uses for the pool. A code the report does not have is skipped and a repeated code counts once; if no listed code exists the columns stay as they are. The page, CSV, PDF, Word, Excel and picture show the same placement (widths are applied to the PDF and Word table headers and to the Excel sheet). The option is also accepted in schedule params and saved design options, so a schedule, a send and a saved design carry the layout. Web: the Page layout panel has a pool of available columns and the report page; columns are dragged between them (native drag and drop), and arrow, size and remove buttons do the same by keyboard. The working copy is kept per browser like calculated columns; a saved design stores it on the server and can be shared read only. Not included: free positioning of blocks on a page, several sections per report.

## Notice to company contacts (contract 0.15.613, migration 1871)
A send or a schedule can also name saved contacts of a company (K3). The mail is a text notice only (report name, as-of time, the sender's note): no figures, no file, no link. It is sent only while the setting `reports.company_contacts` is ON (Settings > Data > Reports, default OFF, changed with a reason, audited); the database gate `report_company_require_on` refuses otherwise, so a direct call cannot bypass the screen. The route is an export action, so the export lock applies, and the caller needs view on Companies. A schedule run sends the notice in a savepoint: a failure or OFF is written to `last_error` and the system users still get their mail. Each contact is logged with the address used in `report_delivery_contacts`. Details: `2026-11-28-report-company-contacts.md`.

## m076: sort option and region/company pickers (contract 0.15.1741, no migration)

- The page gains a region picker and a company picker (contractor companies register). Both ride on the run body that step 1 already accepts; `company_id` was accepted but never applied and now filters the rows (`external_party_id`). Empty means all.
- The same options feed download, print, send and schedule, and the print names them in its filter line.
- Sort: any shown column, ascending or descending, client side over the returned rows of the table and cards views; default keeps the server order. Grouped and chart views keep their own order.
- No new table, role, permission key or endpoint.

### Server-side sort (contract 0.15.1742, no migration)
`sort_by` (a column code of the report) and `sort_dir` (`asc` default, `desc`) are options of `POST /reports/{key}/run`, of the send body and of a schedule's params. The rows are sorted on the server before groups and totals are built (numbers as numbers, text with numeric collation, empty values last, stable); groups, totals and the chart do not depend on the row order. A column the report does not have answers 422. The page sends the picked sort with the run, the PDF, the send and the schedule, so those follow the order on screen. Unit test: `apps/api/test/report-sort.test.ts`.
