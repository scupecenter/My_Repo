## 2026-11-29 (Seed-9): neutral seed for a new installation
- **Change:** the new migration `5060_neutral_seed_regions` (and its copy `db/sql/5060_neutral_seed_regions.sql`) leaves a new installation with one generic region (`REGION-1`) instead of seven regions; it works only when no site exists yet and on unedited seed rows, and does not delete a used region. The applied migration `0013_reference_seed` was not edited. Each installation's regions are created and named from Settings > Lists.
- **Change:** a real mail domain was removed from the `SMTP_FROM` example in `tools/install/README.md`.
- **Addition:** `docs/ops/first-run-checklist.md`: what a new installation starts with and where it is changed.
- **Note:** the test that every table is in `data_reset_plan()` and mentioned in `docs/ops/data-reset.md` already exists in `tests/ops/reset-project-data.test.mjs`; and the staff register draft is already synthetic and read by tests, so it stayed.
