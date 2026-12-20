## API test setup: one template database (2026-11-29)

### Changed
- `apps/api/test/global-setup.ts`: one template database (`<TEST_DB_NAME>_tpl`) is built by running all the migrations, then `app_grants.sql` and the region seed once, and copied for each test database with `CREATE DATABASE ... TEMPLATE` (copies one after another). The per-database steps (document-library off, context key, bootstrap admin) stayed per copy and in their same order. The template database is deleted with the rest at the end of the run. No change to the product, the rights, or the tests themselves.
- Updated `apps/api/README.md`, `infra/README.md`, and `db/README.md`.
