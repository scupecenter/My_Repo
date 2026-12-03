# m208 step 3 of 7 - BI feed source over the Report Center

Status: draft. Contract 0.15.1702 (`/bi/datasets`, `/bi/datasets/{key}`). Migration 1701 (`bi_feed`, mirror `db/sql/1701_bi_feed.sql`) came with step 1.

The Report Center is the source of the BI feed. `bi-report-center.source.ts` is the single file of the feed that imports the Report Center.

## What it does

- **Datasets** are the ready reports the caller may run (`reports.library`), with their keys, groups and EN/AR titles.
- **A read** is a run of that report *as the caller*: rights, region RLS, the hidden-report setting and the report row limit all apply unchanged. Unknown key is 404.
- **Date column for incremental refresh**: Power BI incremental refresh (RangeStart/RangeEnd) needs a date column in every dataset. A register report has the built-in Created column; a computed report (for example the company ranking) has none, so the read adds `as_of_date`, the day of the read, the same on every row. Nothing else about the run changes.

## Access

- The feed stays off by default; it answers only when the BI feed is switched on and the caller is named as an owner (409 or 403 otherwise).
- A personal API token with scope `reports:bi_read` reaches only `/bi`.
- One audit row per call.

## Out of scope

- The OData layer (step 4) and the other feed steps.
- Any widening of what the caller can read: a read can never return more than running the report on the screen would.
