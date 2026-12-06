# Alerts wiring: DigestTab (R11) into Settings > Alerts

Spec note for PR #1634, extracted from the diff against its base branch (`feat/alerts-digest-r11`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Alerts wiring: DigestTab (R11) into Settings > Alerts
- Base branch: `feat/alerts-digest-r11`
- Size: 6 files changed, 24 insertions(+), 1 deletion(-)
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
- en (1): section_alerts_digest
- ar (1): section_alerts_digest

## Tests added
- Alerts section digest (`apps/web/src/pages/settingsAlertsWire_digest.test.tsx`)
- opens the tab at /admin/settings/alerts/digest (`apps/web/src/pages/settingsAlertsWire_digest.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
Tests:
- `apps/web/src/pages/settingsAlertsWire_digest.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-alerts-wire-digest.md`
