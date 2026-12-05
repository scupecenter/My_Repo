# Shell 4/7: palette recents and actions (stacked on #1097)

Spec note for PR #1099, extracted from the diff against its base branch (`feat/shell-quick-create`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Shell 4/7: palette recents and actions (stacked on #1097)
- Base branch: `feat/shell-quick-create`
- Size: 9 files changed, 65 insertions(+), 4 deletions(-)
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
- en (4): recent, actions, action_dark, action_light
- ar (4): recent, actions, action_dark, action_light

## Tests added
- palette: recents and actions (shell 4) (`apps/web/src/components/paletteRecentsActions.test.tsx`)
- shows recent registers and the theme and language actions when nothing is typed, and the theme action switches the theme (`apps/web/src/components/paletteRecentsActions.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/quickCreate.ts`
Tests:
- `apps/web/src/components/paletteRecentsActions.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-shell-palette.md`
