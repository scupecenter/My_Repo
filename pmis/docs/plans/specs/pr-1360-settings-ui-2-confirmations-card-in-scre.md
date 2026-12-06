# Settings UI 2: Confirmations card in Screens > Interface (stacked on #1359)

Spec note for PR #1360, extracted from the diff against its base branch (`settings-ui/shared-components`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings UI 2: Confirmations card in Screens > Interface (stacked on #1359)
- Base branch: `settings-ui/shared-components`
- Size: 7 files changed, 102 insertions(+), 6 deletions(-)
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
- en (0): none
- ar (0): none

## Tests added
- ConfirmationsCard (`apps/web/src/components/confirmationsCard.test.tsx`)
- defaults: on, 5 seconds, no changed badge (`apps/web/src/components/confirmationsCard.test.tsx`)
- turning confirmations off saves at once, shows the badge, and reset puts it back (`apps/web/src/components/confirmationsCard.test.tsx`)
- the countdown length is chosen and reset to 5 (`apps/web/src/components/confirmationsCard.test.tsx`)
- the preview dialog opens with OK counting and closes with Cancel (`apps/web/src/components/confirmationsCard.test.tsx`)

## Files
Code:
- `apps/web/src/components/ConfirmationsCard.tsx`
- `apps/web/src/components/Toggle.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
Tests:
- `apps/web/src/components/confirmationsCard.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-confirmations-card.md`
