# Shell 1/7: Help menu in the top bar

Spec note for PR #1094, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Shell 1/7: Help menu in the top bar
- Base branch: `main`
- Size: 9 files changed, 85 insertions(+), 1 deletion(-)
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
- en (3): menu, shortcuts, tour
- ar (3): menu, shortcuts, tour

## Tests added
- Help menu of the top bar (`apps/web/src/components/helpMenu.test.tsx`)
- opens the list of shortcuts and goes to the Guide and What is new (`apps/web/src/components/helpMenu.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/HelpMenu.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/ShortcutsHelp.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/helpMenu.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-shell-help-menu.md`
