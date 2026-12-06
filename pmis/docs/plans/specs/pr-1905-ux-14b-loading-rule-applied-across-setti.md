# UX-14b: loading rule applied across Settings pages (stacked on #1899)

Spec note for PR #1905, extracted from the diff against its base branch (`feat/loading-polish`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-14b: loading rule applied across Settings pages (stacked on #1899)
- Base branch: `feat/loading-polish`
- Size: 140 files changed, 3571 insertions(+), 133 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1494_site_compare.sql, 1621_header_aliases.sql, 2040_loading_controls.sql, 2771_file_limits.sql, 2772_job_hours.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- PUT /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- GET /reports/site-compare (`apps/api/src/insights/stage-times.controller.ts`)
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
- /reports/site-compare

## Schema models added
- model RegisterHeaderAlias

## Settings keys referenced
- tstd.settings_updated
- common.save
- common.cancel
- ui.guard_settings
- settings.audited
- ui.loading_count_up_ms
- ui.loading_count_up_ms_hint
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
- en (84): ev_progress, ev_ev, ev_cpi, ev_eac, ev_hint, cpi_hint, eac_hint, section_data_training, section_data_schedules, section_data_file-limits, title, tip, note, search, pick, none, change, tasks, approved, open, overdue, worst, status, milestone, region
- ar (84): ev_progress, ev_ev, ev_cpi, ev_eac, ev_hint, cpi_hint, eac_hint, section_data_training, section_data_schedules, section_data_file-limits, title, tip, note, search, pick, none, change, tasks, approved, open, overdue, worst, status, milestone, region

## Tests added
- file limits (`apps/api/test/file-limits.test.ts`)
- defaults are the former code values and the SQL defaults match the code (`apps/api/test/file-limits.test.ts`)
- the SQL ranges match the code ranges (`apps/api/test/file-limits.test.ts`)
- reads the default until a value is applied, ignores a value out of range, and resets (`apps/api/test/file-limits.test.ts`)
- the PUT body is strict: every key, whole numbers inside the range, a reason (`apps/api/test/file-limits.test.ts`)
- migration level words (`apps/api/test/health.test.ts`)
- compares the recorded level with the shipped one (`apps/api/test/health.test.ts`)
- reads the newest folder name of a migrations directory (`apps/api/test/health.test.ts`)
- GET /health (`apps/api/test/health.test.ts`)
- answers words for the database, migrations, storage and the PDF engine, and nothing else (`apps/api/test/health.test.ts`)
- job hours (`apps/api/test/job-hours.test.ts`)
- defaults are the former code hours and the SQL defaults match the code (`apps/api/test/job-hours.test.ts`)
- the SQL run-now list matches the code list (`apps/api/test/job-hours.test.ts`)
- reads the default until a value is applied, ignores a value out of range, and resets (`apps/api/test/job-hours.test.ts`)
- tells the listeners only when an hour changed (`apps/api/test/job-hours.test.ts`)
- the bodies are strict (`apps/api/test/job-hours.test.ts`)
- adds the written column names of Settings after the file\ (`apps/api/test/register-sheets.test.ts`)
- site compare (1494) (`apps/api/test/site-compare.test.ts`)
- refuses the same site twice and an unknown site, and writes nothing (`apps/api/test/site-compare.test.ts`)
- refuses a caller without the sites view (`apps/api/test/site-compare.test.ts`)
- compare two sites (`apps/web/src/components/SiteCompare.test.tsx`)
- picks a second site and shows the task counts and the stage difference (`apps/web/src/components/SiteCompare.test.tsx`)
- QueryFallback variant (`apps/web/src/components/states-queryfallback-variant.test.tsx`)
- draws a table-shaped skeleton when the caller says the content is a table (`apps/web/src/components/states-queryfallback-variant.test.tsx`)
- keeps the list shape by default and the plain line when the polish is off (`apps/web/src/components/states-queryfallback-variant.test.tsx`)
- loadingPolish (`apps/web/src/lib/loadingPolish.test.ts`)
- defaults: everything on, 600 ms, shimmer (`apps/web/src/lib/loadingPolish.test.ts`)
- each switch is separate and the master turns all three off (`apps/web/src/lib/loadingPolish.test.ts`)
- the length is clamped and subtle uses half of it (`apps/web/src/lib/loadingPolish.test.ts`)
- Files and exports limits (Settings > Data) (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- starts at the former code values, shows the environment limits read-only, and saves a change with a reason (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- the server refuses a value outside its range, a missing reason and a stale version (`apps/web/src/pages/settings/FileLimitsSettings.test.tsx`)
- column names of a register import (mock API) (`apps/web/src/pages/settings/HeaderAliases.test.tsx`)
- lists the written names and adds one with a reason (`apps/web/src/pages/settings/HeaderAliases.test.tsx`)
- Schedules (Settings > Data) (`apps/web/src/pages/settings/SchedulesSettings.test.tsx`)
- starts at the former hours, saves a change with a reason, and runs a job now with a reason (`apps/web/src/pages/settings/SchedulesSettings.test.tsx`)
- the server refuses an hour outside 0 to 23, an unknown job, a missing reason and a stale version (`apps/web/src/pages/settings/SchedulesSettings.test.tsx`)
- the separate switches and the count-up length are saved with a reason, and the length is checked (`apps/web/src/pages/settings/loadingPolish.test.tsx`)
- the master switch greys the separate controls (`apps/web/src/pages/settings/loadingPolish.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1494_site_compare/migration.sql`
- `apps/api/prisma/migrations/1621_header_aliases/migration.sql`
- `apps/api/prisma/migrations/2040_loading_controls/migration.sql`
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
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/api/src/finance-hub/finance-controls.service.ts`
- `apps/api/src/health/health-checks.ts`
- `apps/api/src/insights/stage-times.controller.ts`
- `apps/api/src/insights/stage-times.service.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/logs/integrity.service.ts`
- `apps/api/src/logs/logs.service.ts`
- `apps/api/src/mail/mail.controller.ts`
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
- `apps/web/src/api/schedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/CountUp.tsx`
- `apps/web/src/components/EChart.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/SiteCompare.tsx`
- `apps/web/src/components/States.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/loadingPolish.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.x.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/AccessReview.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/ApprovalLevels.tsx`
- `apps/web/src/pages/settings/AutomationCentre.tsx`
- `apps/web/src/pages/settings/CompanyDocumentTypes.tsx`
- `apps/web/src/pages/settings/CompanyOnboardingItems.tsx`
- `apps/web/src/pages/settings/ConfigChanges.tsx`
- and 41 more
Tests:
- `apps/api/test/file-limits.test.ts`
- `apps/api/test/health.test.ts`
- `apps/api/test/job-hours.test.ts`
- `apps/api/test/register-sheets.test.ts`
- `apps/api/test/site-compare.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/CountUp.test.tsx`
- `apps/web/src/components/SiteCompare.test.tsx`
- `apps/web/src/components/states-loading.test.tsx`
- `apps/web/src/components/states-queryfallback-variant.test.tsx`
- `apps/web/src/lib/loadingPolish.test.ts`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.test.tsx`
- `apps/web/src/pages/settings/HeaderAliases.test.tsx`
- `apps/web/src/pages/settings/SchedulesSettings.test.tsx`
- `apps/web/src/pages/settings/loadingPolish.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-health-p2.md`
- `docs/changelog-fragments/2026-12-01-di15-header-aliases.md`
- `docs/changelog-fragments/2026-12-01-site-compare.md`
- `docs/changelog-fragments/2026-12-02-budget-earned-value.md`
- `docs/changelog-fragments/2026-12-02-file-limits.md`
- `docs/changelog-fragments/2026-12-02-loading-controls.md`
- `docs/changelog-fragments/2026-12-02-loading-polish-settings-pages.md`
- `docs/changelog-fragments/2026-12-02-schedules.md`
- `docs/changelog-fragments/2026-12-03-ci-timeout-60.md`
- `docs/customer/compare-sites.md`
- `docs/customer/file-limits.md`
- `docs/customer/schedules.md`
- `docs/reference/relations-map.md`
- `docs/spec/budget-earned-value.md`
- `docs/specs/s3-schedules.md`
- `docs/specs/s5-file-limits.md`
