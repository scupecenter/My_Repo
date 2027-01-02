# feat(finance-hub): hourly rates per role and labor cost per site (totals only)

Spec note for PR #1168, extracted from the diff against its base branch (`feat/budget-category`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(finance-hub): hourly rates per role and labor cost per site (totals only)
- Base branch: `feat/budget-category`
- Size: 153 files changed, 6855 insertions(+), 155 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1020_finance_aging_bands.sql, 1452_time_tracking.sql, 1494_site_compare.sql, 1501_status_update_teams_list.sql, 1621_header_aliases.sql, 1840_time_cost_rates.sql, 2771_file_limits.sql, 2772_job_hours.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- PUT /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- GET /settings/finance-rates (`apps/api/src/finance-hub/finance-budget.controller.ts`)
- PUT /settings/finance-rates (`apps/api/src/finance-hub/finance-budget.controller.ts`)
- GET /reports/site-compare (`apps/api/src/insights/stage-times.controller.ts`)
- GET /import-header-aliases (`apps/api/src/master-import/master-import.controller.ts`)
- PUT /import-header-aliases (`apps/api/src/master-import/master-import.controller.ts`)
- GET /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- PUT /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- POST /settings/schedules/run-now (`apps/api/src/schedules/schedules.controller.ts`)
- GET /week (`apps/api/src/time/time.controller.ts`)
- PUT /entries (`apps/api/src/time/time.controller.ts`)
- POST /timer/start (`apps/api/src/time/time.controller.ts`)
- POST /timer/stop (`apps/api/src/time/time.controller.ts`)
- POST /week/submit (`apps/api/src/time/time.controller.ts`)
- POST /week/decide (`apps/api/src/time/time.controller.ts`)
- GET /team (`apps/api/src/time/time.controller.ts`)

## Contract paths added
- /settings/finance-rates
- /settings/schedules
- /settings/schedules/run-now
- /settings/file-limits
- /time/week
- /time/entries
- /time/week/submit
- /time/week/decide
- /time/timer/start
- /time/timer/stop
- /time/team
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
- fhs.aging_band
- fhs.aging_band_hint
- fhs.aging_drop
- fhs.aging_add_hint
- fhs.aging_add
- frate.hint
- frate.title
- frate.note
- frate.empty
- frate.hourly
- frate.active
- frate.add
- registers.choose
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
- and 7 more

## Strings added (key names)
- en (129): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, title, hint, note, empty, hourly, active, add, labor, labor_hint, labor_unpriced, timesheet, grant, grant_title, grant_note, granted, section_screens_time-tracking, section_data_training, section_data_schedules
- ar (129): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, title, hint, note, empty, hourly, active, add, labor, labor_hint, labor_unpriced, timesheet, grant, grant_title, grant_note, granted, section_screens_time-tracking, section_data_training, section_data_schedules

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
- hourly rates and labor totals (1840) (`apps/api/test/time-cost-rates.test.ts`)
- has the setting and the three functions, and no `rls_cost_totals` policy where `pmis_definer` bypasses RLS (migration 1850, which drops the redundant policy; `apps/api/test/time-cost-rates.test.ts`)
- the totals are identical with and without that policy (same test file)
- a plain user cannot read the rates (`apps/api/test/time-cost-rates.test.ts`)
- an admin saves a rate, an unknown role is refused, and the totals of an unknown site are empty (`apps/api/test/time-cost-rates.test.ts`)
- with entries of three people (`apps/api/test/time-cost-rates.test.ts`)
- a person and an admin on the application role each read only their own time entries (`apps/api/test/time-cost-rates.test.ts`)
- the totals carry exactly site_id, hours, cost and unpriced_hours, and price only the person with a rate (`apps/api/test/time-cost-rates.test.ts`)
- ENG-12 time tracking (`apps/api/test/time.test.ts`)
- is off by default: the week and an entry answer 404 (`apps/api/test/time.test.ts`)
- logs minutes, keeps them per task and day, refuses over the daily maximum, and locks a submitted week (`apps/api/test/time.test.ts`)
- the timer: start, one at a time, stop adds the elapsed minutes, and a stranger sees none of it (`apps/api/test/time.test.ts`)
- a stranger without the grant sees none of the rows, and cannot decide a week (`apps/api/test/time.test.ts`)
- the team is the StatusUpdateTeam list (1424, audit B7): a list-added team posts; a deactivated team is refused but stays filterable (`apps/api/test/x-status.test.ts`)
- status updates: the team select reads the Settings list (${locale}) (`apps/web/e2e/status-update-teams.spec.ts`)
- compare two sites (`apps/web/src/components/SiteCompare.test.tsx`)
- picks a second site and shows the task counts and the stage difference (`apps/web/src/components/SiteCompare.test.tsx`)
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- and 22 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1020_finance_aging_bands/migration.sql`
- `apps/api/prisma/migrations/1452_time_tracking/migration.sql`
- `apps/api/prisma/migrations/1494_site_compare/migration.sql`
- `apps/api/prisma/migrations/1501_status_update_teams_list/migration.sql`
- `apps/api/prisma/migrations/1621_header_aliases/migration.sql`
- `apps/api/prisma/migrations/1840_time_cost_rates/migration.sql`
- `apps/api/prisma/migrations/2771_file_limits/migration.sql`
- `apps/api/prisma/migrations/2772_job_hours/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/contractors/company-records.service.ts`
- `apps/api/src/documents/storage-jobs.service.ts`
- `apps/api/src/file-limits/file-limits.controller.ts`
- `apps/api/src/file-limits/file-limits.schema.ts`
- `apps/api/src/file-limits/file-limits.service.ts`
- `apps/api/src/file-limits/file-limits.ts`
- `apps/api/src/finance-hub/finance-budget.controller.ts`
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/api/src/finance-hub/finance-controls.service.ts`
- `apps/api/src/finance-hub/finance-hub.service.ts`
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
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/schedules/job-hours.ts`
- `apps/api/src/schedules/schedules.controller.ts`
- `apps/api/src/schedules/schedules.schema.ts`
- `apps/api/src/schedules/schedules.service.ts`
- `apps/api/src/status-updates/status-updates.service.ts`
- `apps/api/src/time/time.controller.ts`
- `apps/api/src/time/time.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/fileLimits.ts`
- `apps/web/src/api/financeHub.ts`
- `apps/web/src/api/headerAliases.ts`
- `apps/web/src/api/schedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/timeTracking.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/SiteCompare.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/screenSettings.ts`
- and 36 more
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/file-limits.test.ts`
- `apps/api/test/finance-hub.test.ts`
- `apps/api/test/health.test.ts`
- `apps/api/test/job-hours.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/register-sheets.test.ts`
- `apps/api/test/site-compare.test.ts`
- `apps/api/test/time-cost-rates.test.ts`
- `apps/api/test/time.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/api/test/x-status.test.ts`
- `apps/web/e2e/status-update-teams.spec.ts`
- `apps/web/src/components/SiteCompare.test.tsx`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/Timesheet.test.tsx`
- `apps/web/src/pages/financeAgingBands.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.test.tsx`
- `apps/web/src/pages/settings/FinanceRates.test.tsx`
- `apps/web/src/pages/settings/HeaderAliases.test.tsx`
- `apps/web/src/pages/settings/SchedulesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-finance-aging-bands.md`
- `docs/changelog-fragments/2026-11-29-health-p2.md`
- `docs/changelog-fragments/2026-11-29-time-cost-rates.md`
- `docs/changelog-fragments/2026-12-01-di15-header-aliases.md`
- `docs/changelog-fragments/2026-12-01-site-compare.md`
- `docs/changelog-fragments/2026-12-01-status-update-teams-list.md`
- `docs/changelog-fragments/2026-12-01-timesheet.md`
- `docs/changelog-fragments/2026-12-02-budget-earned-value.md`
- `docs/changelog-fragments/2026-12-02-file-limits.md`
- `docs/changelog-fragments/2026-12-02-schedules.md`
- `docs/changelog-fragments/2026-12-03-ci-timeout-60.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/customer/compare-sites.md`
- `docs/customer/file-limits.md`
- `docs/customer/schedules.md`
- `docs/customer/time-tracking.md`
- `docs/ops/data-reset.md`
- `docs/reference/relations-map.md`
- `docs/spec/budget-earned-value.md`
- `docs/spec/time-cost-rates.md`
- `docs/specs/s3-schedules.md`
- `docs/specs/s5-file-limits.md`
