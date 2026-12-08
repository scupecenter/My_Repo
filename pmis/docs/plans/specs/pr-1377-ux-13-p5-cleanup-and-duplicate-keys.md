# UX-13 p5: cleanup and duplicate keys

Spec note for PR #1377, extracted from the diff against its base branch (`feat/ux13-p4-ui-toggles`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-13 p5: cleanup and duplicate keys
- Base branch: `feat/ux13-p4-ui-toggles`
- Size: 11 files changed, 102 insertions(+), 38 deletions(-)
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
- defaults to auto; a saved choice is the motion dimension of the appearance frame, sent to the profile and kept in the browser key (dual-write) (`apps/web/src/lib/motion.test.ts`)
- honors reduced from the old browser key when the appearance frame has none, and never deletes the key (`apps/web/src/lib/motion.test.ts`)
- applying without save only paints the page (the boot path writes nothing) (`apps/web/src/lib/motion.test.ts`)
- a change applies at once, keeps the old key as fallback (dual-write) and is pushed to the profile (`apps/web/src/lib/toggles.test.ts`)

## Files
Code:
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/TogglesSync.tsx`
- `apps/web/src/lib/motion.ts`
- `apps/web/src/lib/toggles.ts`
- `apps/web/src/mocks/handlers.profile.ts`
- `apps/web/src/pages/settings/MotionSettings.tsx`
Tests:
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/lib/motion.test.ts`
- `apps/web/src/lib/toggles.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-ux13-p5-cleanup.md`
- `docs/specs/browser-to-server-storage.md`
