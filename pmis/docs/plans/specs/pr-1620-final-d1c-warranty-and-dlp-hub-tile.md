# FINAL-D1c: warranty and DLP hub tile

Spec note for PR #1620, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-D1c: warranty and DLP hub tile
- Base branch: `main`
- Size: 7 files changed, 37 insertions(+), 4 deletions(-)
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
- en (0): none
- ar (0): none

## Tests added
- shows the warranty and DLP tile from the alerts strip when that register has dates to watch (`apps/web/src/pages/dashboardHubCards.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/dashboardHubCards.tsx`
Tests:
- `apps/web/src/pages/dashboardHubCards.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-dashboard-warranty-tile.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-warranty-tile.md`
