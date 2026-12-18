# L-Tree batch 1b: side tree for the Media gallery

Spec note for PR #1432, extracted from the diff against its base branch (`feat/library-tree-b1`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-Tree batch 1b: side tree for the Media gallery
- Base branch: `feat/library-tree-b1`
- Size: 89 files changed, 3357 insertions(+), 110 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1020_finance_aging_bands.sql, 1494_site_compare.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql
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

## Contract paths added
- /settings/schedules
- /settings/schedules/run-now
- /settings/file-limits
- /import-header-aliases

## Schema models added
- model RegisterHeaderAlias

## Settings keys referenced
- tstd.settings_updated
- common.save
- common.cancel
- ui.guard_settings
- settings.audited
- fhs.aging_band
- fhs.aging_band_hint
- fhs.aging_drop
- fhs.aging_add_hint
- fhs.aging_add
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
- en (66): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, grant, grant_title, grant_note, granted, section_data_training, section_data_schedules, section_data_file-limits, grant_unresolved, title, note, timers_off, job_daily, job_daily_hint, job_storage_purge, job_storage_purge_hint, job_malware_rescan, job_malware_rescan_hint, job_integrity
- ar (66): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, grant, grant_title, grant_note, granted, section_data_training, section_data_schedules, section_data_file-limits, grant_unresolved, title, note, timers_off, job_daily, job_daily_hint, job_storage_purge, job_storage_purge_hint, job_malware_rescan, job_malware_rescan_hint, job_integrity

## Tests added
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
- adds the written column names of Settings after the file\ (`apps/api/test/register-sheets.test.ts`)
- L-Tree: the media side tree filters the gallery (${locale}) (`apps/web/e2e/library-tree-media.spec.ts`)
- L-Tree: the map mode shows no tree (${locale}) (`apps/web/e2e/library-tree-media.spec.ts`)
- L-Tree: the archive side tree filters the list (${locale}) (`apps/web/e2e/library-tree.spec.ts`)
- SideTree (`apps/web/src/components/SideTree.test.tsx`)
- a click expands a branch and selects it; All clears the selection (`apps/web/src/components/SideTree.test.tsx`)
- the search box filters the tree and keeps the matching paths open (`apps/web/src/components/SideTree.test.tsx`)
- the arrows move and open, Enter selects (`apps/web/src/components/SideTree.test.tsx`)
- collapses to a button and reopens, remembered per user (`apps/web/src/components/SideTree.test.tsx`)
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- S5: the invoice aging bands are a list of 2 to 6 bounds in Settings (`apps/web/src/pages/financeAgingBands.test.tsx`)
- adds a bound, removes one, and keeps at least two (`apps/web/src/pages/financeAgingBands.test.tsx`)
- the Media side tree (`apps/web/src/pages/library/mediaTree.test.tsx`)
- lists site > year > month from the listed items, with counts (`apps/web/src/pages/library/mediaTree.test.tsx`)
- a site filters through site_id, a month through the upload dates; All clears (`apps/web/src/pages/library/mediaTree.test.tsx`)
- stays hidden in the map mode (`apps/web/src/pages/library/mediaTree.test.tsx`)
- the Archive side tree (`apps/web/src/pages/libraryTree.test.tsx`)
- lists the document types and, under the open one, region > site with counts (`apps/web/src/pages/libraryTree.test.tsx`)
- a site node filters the list to that site; All clears (`apps/web/src/pages/libraryTree.test.tsx`)
- a region node filters through the unified filter (`apps/web/src/pages/libraryTree.test.tsx`)
- Files and exports limits (Settings > Data) (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- starts at the former code values, shows the environment limits read-only, and saves a change with a reason (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- the server refuses a value outside its range, a missing reason and a stale version (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- column names of a register import (mock API) (`apps/web/src/pages/settings/HeaderAliases.test.tsx`)
- lists the written names and adds one with a reason (`apps/web/src/pages/settings/HeaderAliases.test.tsx`)
- Schedules (Settings > Data) (`apps/web/src/pages/settings/SchedulesSettings.test.tsx`)
- and 2 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1020_finance_aging_bands/migration.sql`
- `apps/api/prisma/migrations/1494_site_compare/migration.sql`
- `apps/api/prisma/migrations/1621_header_aliases/migration.sql`
- `apps/api/prisma/migrations/2771_file_limits/migration.sql`
- `apps/api/prisma/migrations/2772_job_hours/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/contractors/company-records.service.ts`
- `apps/api/src/documents/storage-jobs.service.ts`
- `apps/api/src/file-limits/file-limits.controller.ts`
- `apps/api/src/file-limits/file-limits.schema.ts`
- `apps/api/src/file-limits/file-limits.service.ts`
- `apps/api/src/file-limits/file-limits.ts`
- `apps/api/src/finance-hub/finance-controls.service.ts`
- `apps/api/src/finance-hub/finance-hub.service.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/logs/integrity.service.ts`
- `apps/api/src/logs/logs.service.ts`
- `apps/api/src/master-import/mapping.service.ts`
- `apps/api/src/master-import/master-import.controller.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/master-import/register-sheets.ts`
- `apps/api/src/media/media-export.service.ts`
- `apps/api/src/schedules/job-hours.ts`
- `apps/api/src/schedules/schedules.controller.ts`
- `apps/api/src/schedules/schedules.schema.ts`
- `apps/api/src/schedules/schedules.service.ts`
- `apps/web/src/api/fileLimits.ts`
- `apps/web/src/api/headerAliases.ts`
- `apps/web/src/api/media.ts`
- `apps/web/src/api/schedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/SideTree.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/Media.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/HeaderAliases.tsx`
- `apps/web/src/pages/settings/SchedulesSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1020_finance_aging_bands.sql`
- `db/sql/1494_site_compare.sql`
- `db/sql/1621_header_aliases.sql`
- `db/sql/2771_file_limits.sql`
- `db/sql/2772_job_hours.sql`
Tests:
- `apps/api/test/file-limits.test.ts`
- `apps/api/test/finance-hub.test.ts`
- `apps/api/test/job-hours.test.ts`
- `apps/api/test/register-sheets.test.ts`
- `apps/web/e2e/library-tree-media.spec.ts`
- `apps/web/e2e/library-tree.spec.ts`
- `apps/web/src/components/SideTree.test.tsx`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/financeAgingBands.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/library/mediaTree.test.tsx`
- `apps/web/src/pages/libraryTree.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.test.tsx`
- `apps/web/src/pages/settings/HeaderAliases.test.tsx`
- `apps/web/src/pages/settings/SchedulesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-finance-aging-bands.md`
- `docs/changelog-fragments/2026-12-01-di15-header-aliases.md`
- `docs/changelog-fragments/2026-12-01-library-tree-archive.md`
- `docs/changelog-fragments/2026-12-01-library-tree-media.md`
- `docs/changelog-fragments/2026-12-02-file-limits.md`
- `docs/changelog-fragments/2026-12-02-schedules.md`
- `docs/changelog-fragments/2026-12-03-ci-timeout-60.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/customer/file-limits.md`
- `docs/customer/schedules.md`
- `docs/reference/relations-map.md`
- `docs/specs/s3-schedules.md`
- `docs/specs/s5-file-limits.md`
