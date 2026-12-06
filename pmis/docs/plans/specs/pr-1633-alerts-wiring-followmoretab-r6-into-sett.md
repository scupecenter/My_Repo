# Alerts wiring: FollowMoreTab (R6) into Settings > Alerts

Spec note for PR #1633, extracted from the diff against its base branch (`feat/follow-more-r6`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Alerts wiring: FollowMoreTab (R6) into Settings > Alerts
- Base branch: `feat/follow-more-r6`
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
- en (1): section_alerts_follow
- ar (1): section_alerts_follow

## Tests added
- Alerts section follow (`apps/web/src/pages/settingsAlertsWire_follow.test.tsx`)
- opens the tab at /admin/settings/alerts/follow (`apps/web/src/pages/settingsAlertsWire_follow.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
Tests:
- `apps/web/src/pages/settingsAlertsWire_follow.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-alerts-wire-follow.md`
