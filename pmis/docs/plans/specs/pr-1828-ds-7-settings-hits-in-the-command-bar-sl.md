# DS-7: Settings hits in the command bar (SL-1 index)

Spec note for PR #1828, extracted from the diff against its base branch (`feat/command-bar-groups`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-7: Settings hits in the command bar (SL-1 index)
- Base branch: `feat/command-bar-groups`
- Size: 8 files changed, 76 insertions(+), 1 deletion(-)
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
- en (2): settings, type_settings
- ar (2): settings, type_settings

## Tests added
- DS-7: a typed word finds the Settings tabs and sections (the SL-1 index) with the Settings badge (`apps/web/src/components/CommandPalette.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/CommandPalette.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-palette-settings-hits.md`
