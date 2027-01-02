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
