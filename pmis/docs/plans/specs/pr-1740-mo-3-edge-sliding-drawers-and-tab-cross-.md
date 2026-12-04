# MO-3: edge-sliding drawers and tab cross-fade (clean re-land of #929)

Spec note for PR #1740, extracted from the diff against its base branch (`feat/motion-roles`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: MO-3: edge-sliding drawers and tab cross-fade (clean re-land of #929)
- Base branch: `feat/motion-roles`
- Size: 10 files changed, 59 insertions(+), 6 deletions(-)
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
- MO-3: the drawer slides from the end edge with a logical sign, in and out (`apps/web/src/styles/motionRoles.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/DrawerFrame.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/styles/motion.css`
Tests:
- `apps/web/src/styles/motionRoles.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-mo3-drawers.md`
