# feat(web): Settings sections in the command palette (SL-1)

Spec note for PR #1023, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): Settings sections in the command palette (SL-1)
- Base branch: `main`
- Size: 10 files changed, 76 insertions(+), 2 deletions(-)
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
- en (1): settings
- ar (1): settings

## Tests added
- CommandPalette (Settings sections, SL-1) (`apps/web/src/components/CommandPalette.test.tsx`)
- lists the matching Settings sections, with the same words as the Settings search (`apps/web/src/components/CommandPalette.test.tsx`)
- shows no Settings section for one letter (`apps/web/src/components/CommandPalette.test.tsx`)
- the menu filter also finds Settings sections (SL-1) (`apps/web/src/components/sidebar.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/CommandPalette.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-palette-settings.md`
