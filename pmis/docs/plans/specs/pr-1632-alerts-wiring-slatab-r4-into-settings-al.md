# Alerts wiring: SlaTab (R4) into Settings > Alerts

Spec note for PR #1632, extracted from the diff against its base branch (`feat/sla-block`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Alerts wiring: SlaTab (R4) into Settings > Alerts
- Base branch: `feat/sla-block`
- Size: 27 files changed, 87 insertions(+), 50 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2796_sla_start_alert.sql, 2797_sla_missing_attachment.sql, 2798_sla_clocks_warnings.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): section_alerts_sla
- ar (1): section_alerts_sla

## Tests added
- sla_start_alerts (2796, S1) (`apps/api/test/sla-start-alert.test.ts`)
- sla_missing_attachment_alerts (2797, S3) (`apps/api/test/sla-start-alert.test.ts`)
- sla_clock_alerts (2798, S2 and R10) (`apps/api/test/sla-start-alert.test.ts`)
- the sla_alerts section (2796): seeded off, checked, closed, saved on its own and put back; the not-started function does nothing while it is off (`apps/api/test/ui-features.test.ts`)
- Alerts section sla (`apps/web/src/pages/settingsAlertsWire_sla.test.tsx`)
- opens the tab at /admin/settings/alerts/sla (`apps/web/src/pages/settingsAlertsWire_sla.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2796_sla_start_alert/migration.sql`
- `apps/api/prisma/migrations/2797_sla_missing_attachment/migration.sql`
- `apps/api/prisma/migrations/2798_sla_clocks_warnings/migration.sql`
- `apps/web/src/api/slaAlerts.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SlaTab.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/2796_sla_start_alert.sql`
- `db/sql/2797_sla_missing_attachment.sql`
- `db/sql/2798_sla_clocks_warnings.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/sla-start-alert.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/settingsAlertsWire_sla.test.tsx`
- `apps/web/src/pages/slaAlerts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-sla-clocks-warnings.md`
- `docs/changelog-fragments/2026-12-01-sla-start-alert.md`
- `docs/changelog-fragments/2026-12-03-alerts-wire-sla.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/reference/relations-map.md`
- `docs/spec/sla-alerts.md`
