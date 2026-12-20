# ADR 0016: Report Center

- Status: Accepted, 2026-11-28 (owner decision). The build is in progress; the pull requests are named in the plan `docs/plans/2026-11-28-companies-report-center-automation.md` once it is on `main`.
- Update 2026-12-04 (checked against main): the Report Center is built: `ReportBuilder` and the `/reports` route exist in the web app. "The build is in progress" above is out of date.
- Update 2026-12-12 (contract 0.15.10810): the ready report library, run API, page, join, saved designs and contractor ranking are built (migration 10810). "The build is in progress" above now means: the library, the page, the join, the designs and the ranking are done; send, schedule and Settings follow in later steps.
- Related: ADR 0008 (file storage), ADR 0017 (Companies page), the `disable_export` lock, `docs/ops/licenses.md`.

## Context
Reports exist as separate screens and exports. Users ask for one place to find a report, set its parameters, look at it, print it, send it by email and schedule it, with the same A4 layout everywhere.

## Decision
1. **One shared A4 print layout** (header, logo, table, footer) comes first. Every report, export and print uses it.
2. **A library of reports** with parameters, grouping and subtotals. Display options: table, cards, grouped, charts. Preview, send now by email and sort sit on top of the library.
3. **Schedule and delivery log.** A report can be scheduled; every delivery is logged with who, when, format and result. A report shows an "as of" stamp.
4. **Output menu.** One menu groups the output actions. Arabic labels: View, Download, Print, Send by email.
5. **PDF on the server** uses a headless Chromium (option B), under hard limits: one render at a time, about 30 seconds timeout, a row cap taken from Settings, no network from the renderer, only our own generated HTML, the shared A4 layout, and the same rights and `disable_export` checks as any export. The new dependency and the image size change are recorded in the pull request and in `THIRD_PARTY_NOTICES.md`.
6. **Settings:** logo and header, allowed formats per role, row limit, hiding a library report, favourites, default recipients per team, and retention of delivery logs.
7. **Rejected, for good:** a link to an external BI tool and a CSV or JSON feed for BI, public report links, a drag-and-drop report designer, free computed fields, per-recipient copies, definition templates, folders and tags.

## Consequences
- Every new report goes into the library and uses the shared layout; a new one-off print layout is refused in review.
- Sharing is by email to named recipients only. No report is reachable without signing in.
- The Chromium render is the only new runtime dependency of the API image; its limits are part of the contract of this feature.
