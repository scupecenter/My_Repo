# UX-13 p3: record memory and recent filters on the server (migration 1402)

Spec note for PR #1372, extracted from the diff against its base branch (`feat/ux13-p2-table-prefs`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-13 p3: record memory and recent filters on the server (migration 1402)
- Base branch: `feat/ux13-p2-table-prefs`
- Size: 134 files changed, 4684 insertions(+), 136 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1020_finance_aging_bands.sql, 1402_user_memory.sql, 1494_site_compare.sql, 1501_status_update_teams_list.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- PUT /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- GET /reports/site-compare (`apps/api/src/insights/stage-times.controller.ts`)
- GET /import-header-aliases (`apps/api/src/master-import/master-import.controller.ts`)
- PUT /import-header-aliases (`apps/api/src/master-import/master-import.controller.ts`)
- GET /memory (`apps/api/src/me/user-memory.controller.ts`)
- POST /memory/import (`apps/api/src/me/user-memory.controller.ts`)
- PUT /memory/:kind (`apps/api/src/me/user-memory.controller.ts`)
- GET /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- PUT /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- POST /settings/schedules/run-now (`apps/api/src/schedules/schedules.controller.ts`)

## Contract paths added
- /settings/schedules
- /settings/schedules/run-now
- /settings/file-limits
- /import-header-aliases
- /reports/site-compare
- /me/memory
- /me/memory/import
- /me/memory/{kind}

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
- en (91): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, ev_progress, ev_ev, ev_cpi, ev_eac, ev_hint, cpi_hint, eac_hint, grant, grant_title, grant_note, granted, section_data_training, section_data_schedules, section_data_file-limits, grant_unresolved, title, tip, note
- ar (91): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, ev_progress, ev_ev, ev_cpi, ev_eac, ev_hint, cpi_hint, eac_hint, grant, grant_title, grant_note, granted, section_data_training, section_data_schedules, section_data_file-limits, grant_unresolved, title, tip, note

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
- UX-13 phase 1: dashboard card notes (`apps/api/test/ux13-storage.test.ts`)
- saves, reads and removes the caller\ (`apps/api/test/ux13-storage.test.ts`)
- one user never sees another user\ (`apps/api/test/ux13-storage.test.ts`)
- UX-13 phase 2: table preferences (`apps/api/test/ux13-storage.test.ts`)
- saves per screen; import adds only the screens the server lacks, never overwrites, repeats as a no-op (`apps/api/test/ux13-storage.test.ts`)
- UX-13 phase 3: record memory and recent filters (`apps/api/test/ux13-storage.test.ts`)
- saves per kind; import adds only the kinds the server lacks, never overwrites, repeats as a no-op (`apps/api/test/ux13-storage.test.ts`)
- the team is the StatusUpdateTeam list (1424, audit B7): a list-added team posts; a deactivated team is refused but stays filterable (`apps/api/test/x-status.test.ts`)
- status updates: the team select reads the Settings list (${locale}) (`apps/web/e2e/status-update-teams.spec.ts`)
- MemorySync (UX-13 phase 3) (`apps/web/src/components/MemorySync.test.tsx`)
- never imports the unscoped legacy browser keys, even when this browser holds only another user\u2019s scoped table prefs (`apps/web/src/components/MemorySync.test.tsx`)
- takes the server memory as the truth and saves later changes (`apps/web/src/components/MemorySync.test.tsx`)
- is local-only when the server has no records: no writes to the server, legacy keys kept, same as before the feature (`apps/web/src/components/MemorySync.test.tsx`)
- keeps the legacy keys and permits a retry when the memory request fails (`apps/web/src/components/MemorySync.test.tsx`)
- compare two sites (`apps/web/src/components/SiteCompare.test.tsx`)
- picks a second site and shows the task counts and the stage difference (`apps/web/src/components/SiteCompare.test.tsx`)
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- and 15 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1020_finance_aging_bands/migration.sql`
- `apps/api/prisma/migrations/1402_user_memory/migration.sql`
- `apps/api/prisma/migrations/1494_site_compare/migration.sql`
- `apps/api/prisma/migrations/1501_status_update_teams_list/migration.sql`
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
- `apps/api/src/me/user-memory.controller.ts`
- `apps/api/src/me/user-memory.schema.ts`
- `apps/api/src/me/user-memory.service.ts`
- `apps/api/src/media/media-export.service.ts`
- `apps/api/src/schedules/job-hours.ts`
- `apps/api/src/schedules/schedules.controller.ts`
- `apps/api/src/schedules/schedules.schema.ts`
- `apps/api/src/schedules/schedules.service.ts`
- `apps/api/src/status-updates/status-updates.service.ts`
- `apps/web/src/api/fileLimits.ts`
- `apps/web/src/api/headerAliases.ts`
- `apps/web/src/api/schedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/userMemory.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/MemorySync.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/SiteCompare.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/recentFilters.ts`
- `apps/web/src/lib/recordMemory.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.lists.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- and 23 more
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/file-limits.test.ts`
- `apps/api/test/finance-hub.test.ts`
- `apps/api/test/health.test.ts`
- `apps/api/test/job-hours.test.ts`
- `apps/api/test/register-sheets.test.ts`
- `apps/api/test/site-compare.test.ts`
- `apps/api/test/ux13-storage.test.ts`
- `apps/api/test/x-status.test.ts`
- `apps/web/e2e/status-update-teams.spec.ts`
- `apps/web/src/components/MemorySync.test.tsx`
- `apps/web/src/components/SiteCompare.test.tsx`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/lib/recentFilters.test.ts`
- `apps/web/src/lib/recordMemory.test.ts`
- `apps/web/src/pages/financeAgingBands.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.test.tsx`
- `apps/web/src/pages/settings/HeaderAliases.test.tsx`
- `apps/web/src/pages/settings/SchedulesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-finance-aging-bands.md`
- `docs/changelog-fragments/2026-11-29-health-p2.md`
- `docs/changelog-fragments/2026-11-30-ux13-p3-record-memory.md`
- `docs/changelog-fragments/2026-12-01-di15-header-aliases.md`
- `docs/changelog-fragments/2026-12-01-site-compare.md`
- `docs/changelog-fragments/2026-12-01-status-update-teams-list.md`
- `docs/changelog-fragments/2026-12-02-budget-earned-value.md`
- `docs/changelog-fragments/2026-12-02-file-limits.md`
- `docs/changelog-fragments/2026-12-02-schedules.md`
- `docs/changelog-fragments/2026-12-03-ci-timeout-60.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/customer/compare-sites.md`
- `docs/customer/file-limits.md`
- `docs/customer/schedules.md`
- `docs/reference/relations-map.md`
- `docs/spec/budget-earned-value.md`
- `docs/specs/browser-to-server-storage.md`
- `docs/specs/s3-schedules.md`
- `docs/specs/s5-file-limits.md`
