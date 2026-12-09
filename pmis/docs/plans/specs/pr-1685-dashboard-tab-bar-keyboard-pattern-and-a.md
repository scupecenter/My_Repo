# Dashboard tab bar: keyboard pattern and a reachable unavailable reason (DB-T)

Status (checked against main 2026-12-09): 21 of 21 points executed, 0 open.

## Done (verified 2026-12-09)

Spec note for PR #1685, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Dashboard tab bar: keyboard pattern and a reachable unavailable reason (DB-T)
- Base branch: `main`
- Size: 4 files changed, 118 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- Dashboard tabs (DB-T) (`apps/web/src/pages/dashboardTabsA11y.test.tsx`)
- moves between the tabs with the arrow keys (the other way in RTL) and Home/End, with the selected tab in the tab order (`apps/web/src/pages/dashboardTabsA11y.test.tsx`)
- moves with the arrows the other way in Arabic (RTL) (`apps/web/src/pages/dashboardTabsA11y.test.tsx`)
- an unavailable tab is aria-disabled: the reason reads on its title, the click does nothing, the tab order skips it (`apps/web/src/pages/dashboardTabsA11y.test.tsx`)

## Files
Code:
- `apps/web/src/pages/Dashboard.tsx`
Tests:
- `apps/web/src/pages/dashboardTabsA11y.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-dashboard-tab-bar-a11y.md`
- `docs/spec/dashboard-tab-bar-a11y.md`
