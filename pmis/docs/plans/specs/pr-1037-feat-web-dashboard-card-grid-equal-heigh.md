# feat(web): dashboard card grid, equal heights, no gaps (DB-A)

Spec note for PR #1037, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): dashboard card grid, equal heights, no gaps (DB-A)
- Base branch: `main`
- Size: 11 files changed, 129 insertions(+), 7 deletions(-)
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
- en (2): extra_dash_grid, extra_dash_grid_hint
- ar (2): extra_dash_grid, extra_dash_grid_hint

## Tests added
- dashboard card grid (DB-4) (`apps/web/src/pages/dashboardGrid.test.ts`)
- pairs the follow-up cards and gives an unpaired one the full width (`apps/web/src/pages/dashboardGrid.test.ts`)
- a hidden card leaves no gap: the plan is made from the shown cards only (`apps/web/src/pages/dashboardGrid.test.ts`)
- a person-chosen half joins the pairing, and the defaults can be left out (DB-A + DB-R) (`apps/web/src/pages/dashboardGrid.test.ts`)
- one grid: the DB-A follow-up cards are half by default and a person-chosen half joins the pairing (DB-A + DB-R) (`apps/web/src/pages/dashboardWidgets.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardLayout.ts`
Tests:
- `apps/web/src/pages/dashboardGrid.test.ts`
- `apps/web/src/pages/dashboardWidgets.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-card-grid.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-card-grid.md`
