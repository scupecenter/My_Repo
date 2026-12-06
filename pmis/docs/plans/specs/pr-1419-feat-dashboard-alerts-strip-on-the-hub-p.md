# feat(dashboard): alerts strip on the hub pages (FINAL-D3 places, part 1)

Spec note for PR #1419, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): alerts strip on the hub pages (FINAL-D3 places, part 1)
- Base branch: `main`
- Size: 8 files changed, 61 insertions(+)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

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
- alerts strip on the hub pages (`apps/web/src/pages/alertsStripHubs.test.tsx`)
- shows on the Data hub (`apps/web/src/pages/alertsStripHubs.test.tsx`)
- shows on the Finance hub (`apps/web/src/pages/alertsStripHubs.test.tsx`)
- shows on the Custom registers hub (`apps/web/src/pages/alertsStripHubs.test.tsx`)

## Files
Code:
- `apps/web/src/pages/CustomRegistersHub.tsx`
- `apps/web/src/pages/DataHub.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/web/src/pages/alertsStripHubs.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-alerts-strip-hubs.md`
- `docs/reference/relations-map.md`
- `docs/spec/alerts-strip-hubs.md`
