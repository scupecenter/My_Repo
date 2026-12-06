# Settings redesign: one switch look for setting checkboxes (rebuild of #1368)

Spec note for PR #1669, extracted from the diff against its base branch (`sr/server-prefs`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings redesign: one switch look for setting checkboxes (rebuild of #1368)
- Base branch: `sr/server-prefs`
- Size: 6 files changed, 100 insertions(+), 1 deletion(-)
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
- Settings switch look (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)
- every Settings tab frame carries the skin, and only the Security tab opts out (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)
- the Screens tab frame does not opt out (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)
- the stylesheet draws setting checkboxes as the shared switch and leaves table pickers and the opt-out alone (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)

## Files
Code:
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/styles/settingsUi.css`
Tests:
- `apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-switch-look.md`
- `docs/customer/settings-redesign.md`
- `docs/reference/settings-ui-coverage.md`
