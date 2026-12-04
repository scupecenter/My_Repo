# feat(web): dashboard colour follow-up and shape cues (DB 11)

Spec note for PR #1045, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): dashboard colour follow-up and shape cues (DB 11)
- Base branch: `main`
- Size: 12 files changed, 75 insertions(+), 7 deletions(-)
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
- chart label colour (DB item 11) (`apps/web/src/components/chartColour.test.tsx`)
- keeps a white label where the colour cannot be resolved (no canvas in tests) and never throws (`apps/web/src/components/chartColour.test.tsx`)
- a late site is a diamond and an on-hold site a square (shape cue, DB item 11) (`apps/web/src/components/siteMap.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/EChart.tsx`
- `apps/web/src/lib/siteMap.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardBits.tsx`
- `apps/web/src/pages/dashboardCharts.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
Tests:
- `apps/web/src/components/chartColour.test.tsx`
- `apps/web/src/components/siteMap.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-colour-cues.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-colour-cues.md`
