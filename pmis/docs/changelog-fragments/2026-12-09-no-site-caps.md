## NO-HARD-CAPS: no limit on the number of sites anywhere

### Decisions
- No hard cap on the number of sites in any function or screen (owner decision, final scope: no limit anywhere). There is no projects table in the schema, and a project is only a 32-character label, so there is no project cap.
- The page size (200) stays because every page is reachable and no row is hidden. Rate limits, login lockout, file size in bytes and the dashboard "top N" arrangements stay, as does the 200-company limit in `company_onboarding_bulk` (a company is not a site). The size-related settings keys follow migration 9585.

### Changed
- Migration 9611: `admin_wf_migration_sites` (was 1000), `wiki_page_save` (200), `weather_forecast_json` (2000), `reg_clean_data_base` (500), `mi_stage_open` (5000 rows), `site_workflow_locks_set` (5000). The patch is textual inside the function, fails if the cap remains, and can be re-run.
- The interface: site comparison shows all sites (was 12), intake forms show all sites (was 50), and the simulation no longer rejects a wiki page with more than 200 sites.
