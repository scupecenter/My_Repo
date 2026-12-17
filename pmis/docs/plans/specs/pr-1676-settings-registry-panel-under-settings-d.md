# Settings registry panel under Settings > Data (FR-8 follow-up)

Spec note for PR #1676, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings registry panel under Settings > Data (FR-8 follow-up)
- Base branch: `main`
- Size: 8 files changed, 148 insertions(+), 1 deletion(-)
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
- setreg.title
- setreg.note
- setreg.search
- setreg.count
- setreg.hide
- setreg.show
- setreg.empty

## Strings added (key names)
- en (13): title, note, search, count, col_key, col_description, col_changed, col_by, col_value, show, hide, empty, section_data_registry
- ar (13): title, note, search, count, col_key, col_description, col_changed, col_by, col_value, show, hide, empty, section_data_registry

## Tests added
- Settings > Data > Settings registry (`apps/web/src/pages/settings/SettingsRegistry.test.tsx`)
- lists each key with its description and last change, and shows the value only on request (`apps/web/src/pages/settings/SettingsRegistry.test.tsx`)
- filters by key or description and reports the empty state (`apps/web/src/pages/settings/SettingsRegistry.test.tsx`)
- is listed under the Data tab for a System Admin (`apps/web/src/pages/settings/SettingsRegistry.test.tsx`)

## Files
Code:
- `apps/web/src/api/settingsRegistry.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SettingsRegistry.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
Tests:
- `apps/web/src/pages/settings/SettingsRegistry.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-settings-registry-panel.md`
