# FT-02 — Portfolio roll-up grid (0.15.4253)

- Date: 2026-12-05. Base: main `2e65a94696`.
- Review: features best-practice review (`features-best-practice-review-2026-12-05.md`, FT-02, P1).
  `git grep "portfolio"` on main found nothing: the programme Dashboard was complete but there was no
  portfolio object, no grouping of sites into named portfolios, and no portfolio-level status update.

## What it does

- The portfolio object: a named grouping of sites (`GET/POST /portfolios`, `PATCH/DELETE
  /portfolios/{id}`), with an accountable owner and an If-Match version. A portfolio holds no progress
  of its own.
- The roll-up grid: `GET /portfolios/{id}` returns one row per member site in the caller's dashboard
  regions, rolled up from the Project Status engine — one run of `dash_project_status` scoped to
  exactly the portfolio's sites (`group_by 'site'`): progress %, planned %, SPI, plus the portfolio
  totals from the same run's card. Each row also carries the site's `overall_status`, its project
  phase, the RAG colour from the saved progress-RAG thresholds (the SPI item; uncoloured until an
  admin turns it on), its priority and owner, its start/end dates (earliest planned start / latest
  due date of its tasks), and its workload (open tasks, of which overdue). The list
  (`GET /portfolios`) shows site counts and the latest status update only — the roll-up is computed
  on the detail, not once per portfolio.
- Priority and owner are judgements of the portfolio, not attributes of the site: a site can sit in
  several portfolios with a different priority (`low` / `medium` / `high` / `critical`) and owner in
  each (`POST /portfolios/{id}/sites`, `PATCH /portfolios/{id}/sites/{site_id}`, `DELETE
  /portfolios/{id}/sites/{site_id}`). The row owner falls back to the portfolio owner when no row
  owner is set.
- The status layer: portfolio-level status updates (`POST /portfolios/{id}/status-updates`), the
  same shape as the region/team weekly updates (health `on_track` / `at_risk` / `off_track`, a
  1–4000 character summary, the current week from Sunday) but kept apart so the weekly flow is
  untouched. A new post for a week supersedes the earlier one; updates are never removed. The detail
  returns the latest 10, newest first.
- Rights: reads need `dashboard.view`; the grid is cut to the caller's dashboard regions (the header
  still counts every member). Writes need a dashboard editor (a System Admin, or a delegation
  covering `dashboard` edit) — the same test in the API and in the `portfolio_*` doors. Every write
  is audited (`portfolio_create` / `portfolio_update` / `portfolio_delete` / `portfolio_site_add` /
  `portfolio_site_set` / `portfolio_site_remove` / `portfolio_status_post`).
- Web: `/portfolios` (list + create, delete for editors) and `/portfolios/{id}` (the grid with a
  progress bar per row, priority editing, add/remove site, the status form and the update list). The
  nav entry `portfolios` opens with Excel workbook + Reports view, like `workload`.

## Files

- DB: `apps/api/prisma/migrations/4253_portfolio_rollup/migration.sql` + byte-identical mirror
  `db/sql/4253_portfolio_rollup.sql` (tables `portfolios`, `portfolio_sites`,
  `portfolio_status_updates`; dashboard-view RLS; the `portfolio_*` doors). Prisma:
  `apps/api/prisma/schema.prisma` (the three models + back-relations on `Site` and `User`).
- API: `apps/api/src/portfolios/portfolios.service.ts`, `apps/api/src/portfolios/portfolios.controller.ts`,
  `apps/api/src/app.module.ts` (own-line registration), `apps/api/src/me/me.service.ts` (nav key +
  `nav.add`).
- Contract: `contracts/openapi.yaml` (changelog 0.15.4253, 5 paths, `PortfolioSummary` /
  `PortfolioSiteRow` / `PortfolioDetail` / `PortfolioStatusUpdate` / `PortfolioCreate` /
  `PortfolioUpdate` / `PortfolioAddSite` / `PortfolioSetSite` / `PortfolioStatusPost`);
  `apps/web/src/api/schema.d.ts` (regenerated shape, edited by hand — no `npm run gen:api` on this
  VM); `apps/web/src/api/types.ts` (the 9 aliases).
- Web: `apps/web/src/api/portfolios.ts` (hooks), `apps/web/src/pages/Portfolios.tsx` (list),
  `apps/web/src/pages/PortfolioDetail.tsx` (the grid), `apps/web/src/pages/Portfolios.test.tsx`,
  `apps/web/src/App.tsx` (routes), `apps/web/src/components/navItems.ts` (entry),
  `apps/web/src/i18n/en.json` + `ar.json` (`portfolios.*`).

## Tests (CI)

- API `apps/api/test/portfolios.test.ts`: create → add two sites (one overdue open task, one open
  task with a future due date, one approved) → the grid shows the workload (open 2, overdue 1), the
  end date, the high priority, the owner falling back to the portfolio owner, and `rag` null while
  the thresholds are off; 401 without a session, 403 for a reader without `dashboard.view` and for a
  non-editor on writes; idempotent re-add; priority/owner change; rename with If-Match and a stale
  version refused (412); a status update lands as the latest one (bad health → 422); remove a site,
  delete the portfolio (404 after). A region-scoped dashboard viewer (region 5 only) sees only the
  region-5 row while the header still counts both members. An unknown owner (422) and an unknown
  site (404) are refused.
- Web `apps/web/src/pages/Portfolios.test.tsx`: the list shows site counts and the latest status,
  and only an editable portfolio offers deletion; the empty state; the detail grid shows progress,
  planned, SPI, RAG, owner, dates and the overdue badge, with dashes (not zeroes) for a site with
  nothing measured yet, and the status update listed; the status and add-site forms are offered to
  an editor.

## Not covered

- Cross-project reporting beyond the grid (an export of the grid is not built here). No new
  permission key, role or grant: portfolios reuse `dashboard.view` for reading and `dashboard`
  edit for writing. The portfolio progress is computed live on the detail, so a portfolio with many
  sites costs one Project Status engine run per view.


> One portfolio model (P0): this FT-02 grouping is an **operational site group** only (`grouping_kind = 'operational_site_group'`, view `operational_site_groups`). The project portfolio model is `pmo_portfolios` (#3913); this grouping never defines or copies a project portfolio.
