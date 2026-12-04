# B2: computed material reconciliation per site, optional per-site BOQ, logged override

Spec note for PR #1959, extracted from the diff against its base branch (`build/gr-5-material-reconciliation`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: B2: computed material reconciliation per site, optional per-site BOQ, logged override
- Base branch: `build/gr-5-material-reconciliation`
- Size: 96 files changed, 4585 insertions(+), 45 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1494_site_compare.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql, 3270_contract_baseline.sql, 3300_mat_recon_computed.sql, 3301_dash_contract_baseline.sql, 4533_mat_recon_variance_retro.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- PUT /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- GET /import-header-aliases (`apps/api/src/master-import/master-import.controller.ts`)
- PUT /import-header-aliases (`apps/api/src/master-import/master-import.controller.ts`)
- GET /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- PUT /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- POST /settings/schedules/run-now (`apps/api/src/schedules/schedules.controller.ts`)
- GET /settings (`apps/api/src/warehouse/contract-baseline.controller.ts`)
- PUT /settings (`apps/api/src/warehouse/contract-baseline.controller.ts`)
- GET /settings (`apps/api/src/warehouse/mat-recon.controller.ts`)
- PUT /settings (`apps/api/src/warehouse/mat-recon.controller.ts`)
- GET /sites/:site_id (`apps/api/src/warehouse/mat-recon.controller.ts`)
- POST /sites/:site_id/override (`apps/api/src/warehouse/mat-recon.controller.ts`)

## Contract paths added
- /warehouse/contract-baseline/settings
- /settings/schedules
- /settings/schedules/run-now
- /settings/file-limits
- /import-header-aliases
- /warehouse/reconciliation/settings
- /warehouse/reconciliation/sites/{site_id}
- /warehouse/reconciliation/sites/{site_id}/override

## Schema models added
- model RegisterHeaderAlias

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited
- tstd.settings_updated
- common.cancel
- schedules.title
- schedules.note
- schedules.timers_off
- schedules.run_title
- schedules.run_note
- schedules.run_button
- schedules.see_runs
- schedules.reg_title
- schedules.reg_note
- logs.job_registry_on
- logs.job_registry_off
- schedules.started

## Strings added (key names)
- en (77): title, note, item, supplied, issued, returned, installed, remaining, contract, site_level, settings_title, settings_note, computed, computed_note, per_site_boq, per_site_boq_note, readonly, confirm, typed_count, variance, variance_reason_hint, section_data_training, section_data_schedules, section_data_file-limits, contract_qty
- ar (77): title, note, item, supplied, issued, returned, installed, remaining, contract, site_level, settings_title, settings_note, computed, computed_note, per_site_boq, per_site_boq_note, readonly, confirm, typed_count, variance, variance_reason_hint, section_data_training, section_data_schedules, section_data_file-limits, contract_qty

## Tests added
- contract baseline (`apps/api/test/contract-baseline.test.ts`)
- is on by default (`apps/api/test/contract-baseline.test.ts`)
- an item with an approved current BOQ line takes the BOQ total; the typed quantity stays (`apps/api/test/contract-baseline.test.ts`)
- file limits (`apps/api/test/file-limits.test.ts`)
- defaults are the former code values and the SQL defaults match the code (`apps/api/test/file-limits.test.ts`)
- the SQL ranges match the code ranges (`apps/api/test/file-limits.test.ts`)
- reads the default until a value is applied, ignores a value out of range, and resets (`apps/api/test/file-limits.test.ts`)
- the PUT body is strict: every key, whole numbers inside the range, a reason (`apps/api/test/file-limits.test.ts`)
- job hours (`apps/api/test/job-hours.test.ts`)
- defaults are the former code hours and the SQL defaults match the code (`apps/api/test/job-hours.test.ts`)
- the SQL run-now list matches the code list (`apps/api/test/job-hours.test.ts`)
- reads the default until a value is applied, ignores a value out of range, and resets (`apps/api/test/job-hours.test.ts`)
- tells the listeners only when an hour changed (`apps/api/test/job-hours.test.ts`)
- the bodies are strict (`apps/api/test/job-hours.test.ts`)
- material reconciliation switches (`apps/api/test/mat-recon.test.ts`)
- has the defaults: computed on, per-site breakdown off (`apps/api/test/mat-recon.test.ts`)
- has the computed, override and admin functions (`apps/api/test/mat-recon.test.ts`)
- computed figures from real movements (3300/4533) (`apps/api/test/mat-recon.test.ts`)
- supplied, issued, returned, installed and remaining come from movements and as-built; the variance rule needs a reason only for the variance; retro rows are not blocked (`apps/api/test/mat-recon.test.ts`)
- adds the written column names of Settings after the file\ (`apps/api/test/register-sheets.test.ts`)
- MatReconPanel (`apps/web/src/components/MatReconPanel.test.tsx`)
- shows the derived remaining and the site-level contract chip (`apps/web/src/components/MatReconPanel.test.tsx`)
- shows the typed count and the computed variance when the record names an item of the table (`apps/web/src/components/MatReconPanel.test.tsx`)
- shows nothing when the computation is off (`apps/web/src/components/MatReconPanel.test.tsx`)
- Settings > Workflow contract baseline (`apps/web/src/pages/settings/ContractBaseline.test.tsx`)
- is on by default and saves a change with a reason (`apps/web/src/pages/settings/ContractBaseline.test.tsx`)
- is read only without the edit right (`apps/web/src/pages/settings/ContractBaseline.test.tsx`)
- Files and exports limits (Settings > Data) (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- starts at the former code values, shows the environment limits read-only, and saves a change with a reason (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- the server refuses a value outside its range, a missing reason and a stale version (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- column names of a register import (mock API) (`apps/web/src/pages/settings/HeaderAliases.test.tsx`)
- lists the written names and adds one with a reason (`apps/web/src/pages/settings/HeaderAliases.test.tsx`)
- Settings material reconciliation (`apps/web/src/pages/settings/MatReconSettings.test.tsx`)
- has the defaults and saves the per-site switch with a reason (`apps/web/src/pages/settings/MatReconSettings.test.tsx`)
- is read only without the edit right (`apps/web/src/pages/settings/MatReconSettings.test.tsx`)
- Schedules (Settings > Data) (`apps/web/src/pages/settings/SchedulesSettings.test.tsx`)
- starts at the former hours, saves a change with a reason, and runs a job now with a reason (`apps/web/src/pages/settings/SchedulesSettings.test.tsx`)
- the server refuses an hour outside 0 to 23, an unknown job, a missing reason and a stale version (`apps/web/src/pages/settings/SchedulesSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1494_site_compare/migration.sql`
- `apps/api/prisma/migrations/1621_header_aliases/migration.sql`
- `apps/api/prisma/migrations/2771_file_limits/migration.sql`
- `apps/api/prisma/migrations/2772_job_hours/migration.sql`
- `apps/api/prisma/migrations/3270_contract_baseline/migration.sql`
- `apps/api/prisma/migrations/3300_mat_recon_computed/migration.sql`
- `apps/api/prisma/migrations/3301_dash_contract_baseline/migration.sql`
- `apps/api/prisma/migrations/4533_mat_recon_variance_retro/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/contractors/company-records.service.ts`
- `apps/api/src/documents/storage-jobs.service.ts`
- `apps/api/src/file-limits/file-limits.controller.ts`
- `apps/api/src/file-limits/file-limits.schema.ts`
- `apps/api/src/file-limits/file-limits.service.ts`
- `apps/api/src/file-limits/file-limits.ts`
- `apps/api/src/finance-hub/finance-controls.service.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/logs/integrity.service.ts`
- `apps/api/src/logs/logs.service.ts`
- `apps/api/src/master-import/mapping.service.ts`
- `apps/api/src/master-import/master-import.controller.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/master-import/register-maps/index.csv`
- `apps/api/src/master-import/register-maps/material_reconciliation.csv`
- `apps/api/src/master-import/register-sheets.ts`
- `apps/api/src/media/media-export.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/schedules/job-hours.ts`
- `apps/api/src/schedules/schedules.controller.ts`
- `apps/api/src/schedules/schedules.schema.ts`
- `apps/api/src/schedules/schedules.service.ts`
- `apps/api/src/warehouse/contract-baseline.controller.ts`
- `apps/api/src/warehouse/contract-baseline.service.ts`
- `apps/api/src/warehouse/mat-recon.controller.ts`
- `apps/api/src/warehouse/mat-recon.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/contractBaseline.ts`
- `apps/web/src/api/fileLimits.ts`
- `apps/web/src/api/headerAliases.ts`
- `apps/web/src/api/matRecon.ts`
- `apps/web/src/api/schedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/MatReconPanel.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/ContractBaselineSettings.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.tsx`
- `apps/web/src/pages/settings/HeaderAliases.tsx`
- `apps/web/src/pages/settings/MatReconSettings.tsx`
- `apps/web/src/pages/settings/SchedulesSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1494_site_compare.sql`
- and 7 more
Tests:
- `apps/api/test/contract-baseline.test.ts`
- `apps/api/test/file-limits.test.ts`
- `apps/api/test/job-hours.test.ts`
- `apps/api/test/mat-recon.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/register-sheets.test.ts`
- `apps/web/src/components/MatReconPanel.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ContractBaseline.test.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.test.tsx`
- `apps/web/src/pages/settings/HeaderAliases.test.tsx`
- `apps/web/src/pages/settings/MatReconSettings.test.tsx`
- `apps/web/src/pages/settings/SchedulesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-di15-header-aliases.md`
- `docs/changelog-fragments/2026-12-02-contract-baseline.md`
- `docs/changelog-fragments/2026-12-02-file-limits.md`
- `docs/changelog-fragments/2026-12-02-mat-recon-computed.md`
- `docs/changelog-fragments/2026-12-02-schedules.md`
- `docs/changelog-fragments/2026-12-03-ci-timeout-60.md`
- `docs/customer/file-limits.md`
- `docs/customer/schedules.md`
- `docs/reference/relations-map.md`
- `docs/spec/material-reconciliation-computed.md`
- `docs/spec/warehouse-contract-baseline.md`
- `docs/specs/s3-schedules.md`
- `docs/specs/s5-file-limits.md`
