# Spec: portfolio rollup (N-133, contract 0.15.2003, migration 2640)

Date: 2026-12-02. Approved build; the multi-project foundation is established fully even if a second project comes later.

## Goal

One screen that aggregates progress across all projects, regions and sites: the projects side by side for comparison, each with
its weighted progress against plan, its SPI, its site count, the same figures per region, and its best and worst site. The screen
lives at `/portfolio` and opens from a tile of the dashboard hub (the hub tiles card, FINAL-D1). Everything is configurable in
Settings > Dashboard > Portfolio with an on/off switch, default OFF, so nothing changes on deploy.

## Foundation (migration 2640, mirror db/sql/2640_portfolio_rollup.sql)

- `projects`: the carrier of the project as an access scope (code, name_en, name_ar, is_active). Row-level security is on and forced:
  every row stays readable by every role (`projects_read`), writes are the migration role only (`rls_seed_write`). No
  membership or scope yet. Rows are managed by migration. It is KEEP in the data reset.
- `sites.project_id`: nullable, ON DELETE RESTRICT (a project with sites cannot be dropped by mistake), indexed.
- One seeded project `program` (name EN "Program", AR "البرنامج") takes every existing site, so the rollup shows real figures from day one.
- The setting `dashboard.portfolio` (enabled; default off) with a guarded reader and writer in the shape of
  progress_rag_json / admin_save_progress_rag (0573): admin.settings edit for all regions, reason, If-Match, audit
  `portfolio_update` with before and after.
- `portfolio_rollup(ref)`: per project and per project x region the same weighted figures as the dashboard's region rows
  (dash_ps_rows, 058), over the same temp tables built by dash_build_items for the caller's dashboard scope; cancelled sites are
  left out, central items stay out (they count only project-wide). Site counts come from the in-scope site set, so a project
  whose sites have no weighted items still shows. dash_ps_rows itself stays byte-stable for the dashboard.

## API (additive, read only)

- `GET /portfolio/rollup` (`dashboard.view`): the projects of the caller's dashboard regions, each with `sites`,
  `progress_pct`, `planned_pct`, `spi`, per-region rows, `best_site` and `worst_site`. 404 while the setting is off. The heavy
  computation shares the 30 s dashboard cache, keyed by the caller's region scope.
- `GET`/`PUT /settings/dashboard/portfolio`: the switch (read `dashboard.view`; write System Admin or an all-regions delegate
  of `admin.settings` edit, reason, If-Match).

## RAG

Each project carries `rag` (`green` | `amber` | `red` | null). Today it is coloured from the saved SPI thresholds of
`dashboard.progress_rag` (0.15.432) and stays null until an admin saves them. The decision lives in one place
(`PortfolioService.ragFor`): when the unified RAG engine ENG-19 exists, that one method reads it instead. Regions and sites keep
their plain figures.

## Web

- `/portfolio`: one card per project (side by side, one column on the phone): name (EN/AR), the RAG chip when coloured,
  progress / planned / SPI, the site count, the best and worst site chips, and a region table (region, sites, progress,
  planned, SPI). Off: the screen says so and links to the settings. No weighted figures: an empty state.
- Dashboard hub: a portfolio tile (project count) shows only while the setting is on and the rollup answers.
- Settings > Dashboard: a Portfolio section (own save, reason, audit), above the progress figure colours.
- EN+AR strings throughout.

## Not in this change

- Editing the project of a site in the admin site form: rows of `projects` are managed by migration until the programme is set
  up; the column and the seed make the rollup complete today.
- Project-level RAG from ENG-19 (its owner builds the engine; the seam is `ragFor`).
- No permission, role, grant or delegation change; no new permission key.

## Owner review items (listed in the pull request)

New table `projects`, new column `sites.project_id`, GRANT SELECT on `projects`, three new functions (portfolio_json,
admin_save_portfolio, portfolio_rollup) with EXECUTE granted to the application role, the seed and backfill of `program`, the
setting key `dashboard.portfolio`.

## Multi Project membership slice (7226)

Membership (`project_members`, forced RLS), full settings (`multi_project.config`, off by default), the permission-filtered directory (`GET /projects`), the post-login picker, the switcher and the own-default door (`PUT /projects/default`) are prepared on this carrier. The default project is program. Signed-context project isolation follows after the link-enforcement carriers merge.
