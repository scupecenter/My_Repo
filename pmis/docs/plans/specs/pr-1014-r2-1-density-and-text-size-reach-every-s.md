# R2-1: density and text size reach every screen

Spec note for PR #1014, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R2-1: density and text size reach every screen
- Base branch: `main`
- Size: 23 files changed, 74 insertions(+), 22 deletions(-)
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
- ui.new
- ui.new_preview

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Text size reaches every text (R2-1) (`apps/web/src/styles/textSize.test.ts`)
- the Tailwind sizes are scaled by --fs, and the choice sets it (`apps/web/src/styles/textSize.test.ts`)
- no screen fixes its text in pixels (use text-3xs, text-2xs or a Tailwind size so the choice applies) (`apps/web/src/styles/textSize.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/Avatar.tsx`
- `apps/web/src/components/FormatRulesEditor.tsx`
- `apps/web/src/components/NewBadge.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/components/SitesTimeline.tsx`
- `apps/web/src/components/TileMap.tsx`
- `apps/web/src/components/TripDots.tsx`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
- `apps/web/src/styles/appearance.css`
- `apps/web/src/styles/index.css`
- `apps/web/tailwind.config.js`
Tests:
- `apps/web/src/styles/textSize.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-text-size-rollout.md`
