# SL-2 rollout 1: multi-card Settings bar + 7 screens move Save into it (stacked on #887)

Spec note for PR #1760, extracted from the diff against its base branch (`feat/settings-shell`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-2 rollout 1: multi-card Settings bar + 7 screens move Save into it (stacked on #887)
- Base branch: `feat/settings-shell`
- Size: 12 files changed, 134 insertions(+), 39 deletions(-)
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
- common.save
- common.cancel
- settings.shell_unsaved
- settings.shell_discard

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- a page with several cards gets one bar row per card, each with its own Save and Discard (`apps/web/src/pages/settings/settingsShell.test.tsx`)

## Files
Code:
- `apps/web/src/pages/settings/DashEmptyStateSettings.tsx`
- `apps/web/src/pages/settings/DashNumberFormatSettings.tsx`
- `apps/web/src/pages/settings/DataHubSettings.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/SettingsShell.tsx`
Tests:
- `apps/web/src/pages/settings/settingsShell.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-settings-shell-save.md`
