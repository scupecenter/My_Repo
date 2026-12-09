# Alerts shell: combined wiring of due-dates, sla, quiet-time and jobs (REN-R5)

Spec note for PR #1864, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Alerts shell: combined wiring of due-dates, sla, quiet-time and jobs (REN-R5)
- Base branch: `main`
- Size: 30 files changed, 1753 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1560_sla_start_alert.sql, 1561_sla_missing_attachment.sql, 1562_sla_clocks_warnings.sql, 1570_due_date_alerts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited
- common.remove

## Strings added (key names)
- en (45): section_alerts_due-dates, section_alerts_sla, section_alerts_quiet-time, section_alerts_jobs, t_due_date, t_step_not_started, t_attachment_missing, t_sla_passed, t_sla_ending_soon, t_sla_overdue, title, note, enabled, enabled_hint, lead, lead_bad, sources, snag, issue, risk, meeting_action, document, start, start_hint, missing
- ar (45): section_alerts_due-dates, section_alerts_sla, section_alerts_quiet-time, section_alerts_jobs, t_due_date, t_step_not_started, t_attachment_missing, t_sla_passed, t_sla_ending_soon, t_sla_overdue, title, note, enabled, enabled_hint, lead, lead_bad, sources, snag, issue, risk, meeting_action, document, start, start_hint, missing

## Tests added
- sla_start_alerts (1560, S1) (`apps/api/test/sla-start-alert.test.ts`)
- is off by default, alerts the holder once per opening after the share of the SLA, and leaves a young step alone (`apps/api/test/sla-start-alert.test.ts`)
- sla_missing_attachment_alerts (1561, S3) (`apps/api/test/sla-start-alert.test.ts`)
- is off by default and alerts the holder once, only while a mandatory attachment is missing and the share of the SLA has passed (`apps/api/test/sla-start-alert.test.ts`)
- the due_dates section (1570): seeded off, checked, closed, saved on its own and put back; the function does nothing while it is off (`apps/api/test/ui-features.test.ts`)
- the sla_alerts section (1560): seeded off, checked, closed, saved on its own and put back; the not-started function does nothing while it is off (`apps/api/test/ui-features.test.ts`)
- Due dates tab (`apps/web/src/pages/dueDates.test.tsx`)
- is off by default (`apps/web/src/pages/dueDates.test.tsx`)
- reads the lead days and rejects bad ones (`apps/web/src/pages/dueDates.test.tsx`)
- shows the switch off, turning it on opens the days, a bad value blocks the save (`apps/web/src/pages/dueDates.test.tsx`)
- shows one card per alert area and the Expiry count; every card opens its own section (`apps/web/src/pages/settings/alertsOverview.test.tsx`)
- SLA tab (`apps/web/src/pages/slaAlerts.test.tsx`)
- is off by default (`apps/web/src/pages/slaAlerts.test.tsx`)
- shows the switch off with the share and the two recipients, save disabled (`apps/web/src/pages/slaAlerts.test.tsx`)
- turning it on opens the share, and a share outside 1 to 100 blocks the save (`apps/web/src/pages/slaAlerts.test.tsx`)
- the missing-attachment alert is off by default, opens its share when turned on, and blocks a bad share (`apps/web/src/pages/slaAlerts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1560_sla_start_alert/migration.sql`
- `apps/api/prisma/migrations/1561_sla_missing_attachment/migration.sql`
- `apps/api/prisma/migrations/1562_sla_clocks_warnings/migration.sql`
- `apps/api/prisma/migrations/1570_due_date_alerts/migration.sql`
- `apps/web/src/api/dueDates.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/slaAlerts.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/AlertsOverview.tsx`
- `apps/web/src/pages/settings/DueDatesTab.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SlaTab.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1560_sla_start_alert.sql`
- `db/sql/1561_sla_missing_attachment.sql`
- `db/sql/1562_sla_clocks_warnings.sql`
- `db/sql/1570_due_date_alerts.sql`
Tests:
- `apps/api/test/sla-start-alert.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/dueDates.test.tsx`
- `apps/web/src/pages/settings/alertsOverview.test.tsx`
- `apps/web/src/pages/slaAlerts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-due-dates.md`
- `docs/changelog-fragments/2026-12-01-sla-start-alert.md`
