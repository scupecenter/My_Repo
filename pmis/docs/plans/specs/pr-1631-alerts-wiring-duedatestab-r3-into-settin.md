# Alerts wiring: DueDatesTab (R3) into Settings > Alerts

Spec note for PR #1631, extracted from the diff against its base branch (`feat/due-dates-r3`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Alerts wiring: DueDatesTab (R3) into Settings > Alerts
- Base branch: `feat/due-dates-r3`
- Size: 7 files changed, 27 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (1): section_alerts_due-dates
- ar (1): section_alerts_due-dates

## Tests added
- Alerts section due-dates (`apps/web/src/pages/settingsAlertsWire_due-dates.test.tsx`)
- opens the tab at /admin/settings/alerts/due-dates (`apps/web/src/pages/settingsAlertsWire_due-dates.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/settingsAlertsWire_due-dates.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-alerts-wire-due-dates.md`
