# SLA block: not-started, missing attachment, per-register clocks, warnings (draft)

Spec note for PR #1604, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SLA block: not-started, missing attachment, per-register clocks, warnings (draft)
- Base branch: `main`
- Size: 23 files changed, 1442 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1560_sla_start_alert.sql, 1561_sla_missing_attachment.sql, 1562_sla_clocks_warnings.sql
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
- common.remove
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (30): t_step_not_started, t_attachment_missing, t_sla_passed, t_sla_ending_soon, t_sla_overdue, title, note, start, start_hint, missing, missing_hint, after, pct_bad, to_assignee, to_leads, warn, warn_hint, overdue, overdue_hint, overdue_after, days_bad, clocks, clocks_hint, clock_register, clock_from
- ar (30): t_step_not_started, t_attachment_missing, t_sla_passed, t_sla_ending_soon, t_sla_overdue, title, note, start, start_hint, missing, missing_hint, after, pct_bad, to_assignee, to_leads, warn, warn_hint, overdue, overdue_hint, overdue_after, days_bad, clocks, clocks_hint, clock_register, clock_from

## Tests added
- sla_start_alerts (1560, S1) (`apps/api/test/sla-start-alert.test.ts`)
- is off by default, alerts the holder once per opening after the share of the SLA, and leaves a young step alone (`apps/api/test/sla-start-alert.test.ts`)
- sla_missing_attachment_alerts (1561, S3) (`apps/api/test/sla-start-alert.test.ts`)
- is off by default and alerts the holder once, only while a mandatory attachment is missing and the share of the SLA has passed (`apps/api/test/sla-start-alert.test.ts`)
- sla_clock_alerts (1562, S2 and R10) (`apps/api/test/sla-start-alert.test.ts`)
- is off by default: no clocks, no warning and no escalation write anything (`apps/api/test/sla-start-alert.test.ts`)
- tells the holder once when a record clock has run out, and leaves a closed or running one alone (`apps/api/test/sla-start-alert.test.ts`)
- warns the holder once at warn_at_pct of the days, only while the clock has not run out, and escalates an overdue clock once (`apps/api/test/sla-start-alert.test.ts`)
- warns the holder of a step at the share of its SLA maximum and escalates a step past it, once each (`apps/api/test/sla-start-alert.test.ts`)
- lists the five kinds in the notification catalogue and calls the clock job from the hourly tick (`apps/api/test/sla-start-alert.test.ts`)
- the sla_alerts section (1560): seeded off, checked, closed, saved on its own and put back; the not-started function does nothing while it is off (`apps/api/test/ui-features.test.ts`)
- SLA tab (`apps/web/src/pages/slaAlerts.test.tsx`)
- is off by default (`apps/web/src/pages/slaAlerts.test.tsx`)
- shows the switch off with the share and the two recipients, save disabled (`apps/web/src/pages/slaAlerts.test.tsx`)
- turning it on opens the share, and a share outside 1 to 100 blocks the save (`apps/web/src/pages/slaAlerts.test.tsx`)
- the missing-attachment alert is off by default, opens its share when turned on, and blocks a bad share (`apps/web/src/pages/slaAlerts.test.tsx`)
- the warning switch is off by default, opens its share (80) when turned on, and blocks a bad share (`apps/web/src/pages/slaAlerts.test.tsx`)
- the overdue escalation is off by default, opens its days (1) when turned on, and blocks 0 days (`apps/web/src/pages/slaAlerts.test.tsx`)
- a clock is added empty and blocks the save until its register and fields are filled, and it can be removed (`apps/web/src/pages/slaAlerts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1560_sla_start_alert/migration.sql`
- `apps/api/prisma/migrations/1561_sla_missing_attachment/migration.sql`
- `apps/api/prisma/migrations/1562_sla_clocks_warnings/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/slaAlerts.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/SlaTab.tsx`
- `contracts/openapi.yaml`
- `db/sql/1560_sla_start_alert.sql`
- `db/sql/1561_sla_missing_attachment.sql`
- `db/sql/1562_sla_clocks_warnings.sql`
Tests:
- `apps/api/test/sla-start-alert.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/slaAlerts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-sla-clocks-warnings.md`
- `docs/changelog-fragments/2026-12-01-sla-start-alert.md`
- `docs/reference/relations-map.md`
- `docs/spec/sla-alerts.md`
