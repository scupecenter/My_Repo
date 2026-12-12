# E10: keyboard flow (Enter between fields, Ctrl+Enter, Ctrl+S, cell Enter-down)

Spec note for PR #1001, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E10: keyboard flow (Enter between fields, Ctrl+Enter, Ctrl+S, cell Enter-down)
- Base branch: `main`
- Size: 11 files changed, 139 insertions(+), 11 deletions(-)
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
- en (4): save, submit, fields, esc
- ar (4): save, submit, fields, esc

## Tests added
- E10 keyboard flow (`apps/web/src/lib/formKeys.test.tsx`)
- Enter moves to the next one-line field; Ctrl+Enter and Ctrl+S submit; Enter in a textarea is left alone (`apps/web/src/lib/formKeys.test.tsx`)
- isAdvanceKey ignores pickers and modifiers (`apps/web/src/lib/formKeys.test.tsx`)
- Ctrl+S on a page presses the enabled accent -save button, not a disabled one (`apps/web/src/lib/formKeys.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/InlineCell.tsx`
- `apps/web/src/components/InlinePanel.tsx`
- `apps/web/src/components/ShortcutsHelp.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/formKeys.ts`
Tests:
- `apps/web/src/lib/formKeys.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-e10-keyboard-flow.md`
