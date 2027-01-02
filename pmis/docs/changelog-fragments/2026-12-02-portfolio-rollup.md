## Portfolio rollup: progress of all projects in one screen (N-133)

### Decisions
- A portfolio layer above the project: a reference table `projects` like `regions` (no row security, read by the application role, its rows managed by migrations while setting up the multi-project programme), and an optional `sites.project_id` column with deletion of a project that has sites prevented.
- One seeded project, `program`, takes all existing sites, so the real numbers appear from day one.
- The screen and the hub card sit behind a settings switch (Dashboard, Portfolio), off by default; nothing changes on deployment.
- Each project's RAG colour is computed today from the SPI thresholds saved in the progress-colour settings, and stays uncoloured until the admin saves them; once the unified RAG engine ENG-19 exists, the grade is read from it in one place.

### Added
- Migration 2640: the table, the column, the seed and three functions (the switch reader, its audited writer with a reason and If-Match and a `portfolio_update` audit, and the rollup calculation with the same weighting as the dashboard over the viewer's scoped sites).
- Contract 0.15.2003: GET /portfolio/rollup (progress, plan, SPI and site count for each project and region, and the best and worst site) and GET/PUT /settings/dashboard/portfolio.
- The /portfolio screen: a card per project side by side for comparison (one column on mobile) with the colour badge, its numbers, its regions and its two standout sites, and a card in the dashboard hub that appears only when switched on. Fully Arabic and English.

### Changed
- No change to permissions: no new role, grant or key; the new things (table, column, SELECT grant and function execution, the `program` seed, the settings switch) are enumerated in the merge request for the owner's review.
