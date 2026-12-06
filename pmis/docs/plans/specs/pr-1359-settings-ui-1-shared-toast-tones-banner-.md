# Settings UI 1: shared toast tones, banner, toggle, changed badge, save bar, countdown confirm

Spec note for PR #1359, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings UI 1: shared toast tones, banner, toggle, changed badge, save bar, countdown confirm
- Base branch: `main`
- Size: 13 files changed, 483 insertions(+), 18 deletions(-)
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
- toast tones (`apps/web/src/components/settingsUi.test.tsx`)
- disabled, locked and enabled have their own tone; locked stays until closed (`apps/web/src/components/settingsUi.test.tsx`)
- merges same-key toasts into one summary (`apps/web/src/components/settingsUi.test.tsx`)
- never shows more than three (`apps/web/src/components/settingsUi.test.tsx`)
- Show confirmations off hides success tones but never an error or a lock (`apps/web/src/components/settingsUi.test.tsx`)
- InfoBanner (`apps/web/src/components/settingsUi.test.tsx`)
- error uses role alert, others a status; tone is data-tone; close is remembered (`apps/web/src/components/settingsUi.test.tsx`)
- renders nothing without content (`apps/web/src/components/settingsUi.test.tsx`)
- Toggle (`apps/web/src/components/settingsUi.test.tsx`)
- is a switch that flips and shows the reason when locked (`apps/web/src/components/settingsUi.test.tsx`)
- SettingRow (`apps/web/src/components/settingsUi.test.tsx`)
- shows the changed badge and a reset only when the value differs (`apps/web/src/components/settingsUi.test.tsx`)
- SaveBar (`apps/web/src/components/settingsUi.test.tsx`)
- is hidden with no changes (`apps/web/src/components/settingsUi.test.tsx`)
- shows the count and the review list with old and new values (`apps/web/src/components/settingsUi.test.tsx`)
- admin settings: Save opens the review, needs a reason of 3 characters, then saves with it (`apps/web/src/components/settingsUi.test.tsx`)
- Discard calls back (`apps/web/src/components/settingsUi.test.tsx`)
- CountdownConfirm (`apps/web/src/components/settingsUi.test.tsx`)
- normal confirmation: OK is active at once (`apps/web/src/components/settingsUi.test.tsx`)
- high risk: OK disabled and counting, Cancel focused and active, OK carries the action after (`apps/web/src/components/settingsUi.test.tsx`)
- zero seconds turns the countdown off; the setting is read and bounded (`apps/web/src/components/settingsUi.test.tsx`)
- Arabic labels exist (`apps/web/src/components/settingsUi.test.tsx`)

## Files
Code:
- `apps/web/src/components/ChangedBadge.tsx`
- `apps/web/src/components/CountdownConfirm.tsx`
- `apps/web/src/components/InfoBanner.tsx`
- `apps/web/src/components/SaveBar.tsx`
- `apps/web/src/components/Toast.tsx`
- `apps/web/src/components/Toggle.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/confirmPrefs.ts`
- `apps/web/src/styles/index.css`
- `apps/web/src/styles/settingsUi.css`
Tests:
- `apps/web/src/components/settingsUi.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-shared-components.md`
