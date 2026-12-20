# Settings redesign: Alerts tab switch rows (rebuild of #1391)

Spec note for PR #1671, extracted from the diff against its base branch (`sr/screens-tab`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings redesign: Alerts tab switch rows (rebuild of #1391)
- Base branch: `sr/screens-tab`
- Size: 52 files changed, 950 insertions(+), 137 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1623_confirmation_prefs.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- threads.enabled
- threads.enabled_note
- threads.notify
- threads.notify_note
- ddf.enabled
- ddf.banner
- des.na_label
- des.empty_actions
- dnf.grouping
- dnf.arabic_digits
- dhs.badge
- tstd.display_wrap
- tstd.display_zebra
- tstd.display_groupbar
- tstd.display_rangeedit
- fps.enabled
- fps.show_distance
- ui.av_in_lists
- ui.new_enabled
- ui.inbox_tabs
- ui.panel_tabs
- ui.guard_enabled
- ui.my_day_enabled
- maps.enabled
- sui.enabled
- sui.disabled
- motion.swipe_label
- motion.celebrate_label
- motion.swipe_note
- common.yes
- and 11 more

## Strings added (key names)
- en (2): settings_mode, show_confirmations
- ar (2): settings_mode, show_confirmations

## Tests added
- show_confirmations and confirm_countdown: in the options, defaulted, chosen personally, validated, defaulted by the organization (`apps/api/test/ui-identity.test.ts`)
- ConfirmationsCard (server profile) (`apps/web/src/components/confirmationsCard.test.tsx`)
- defaults: on, 5 seconds, no changed badge (`apps/web/src/components/confirmationsCard.test.tsx`)
- turning confirmations off is saved to the profile, shows the badge, and reset puts it back (`apps/web/src/components/confirmationsCard.test.tsx`)
- the countdown length is chosen and reset to 5 (`apps/web/src/components/confirmationsCard.test.tsx`)
- the preview dialog opens with OK counting and closes with Cancel (`apps/web/src/components/confirmationsCard.test.tsx`)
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
- SwitchRow (`apps/web/src/components/switchRow.test.tsx`)
- is a switch with its label as the name (`apps/web/src/components/switchRow.test.tsx`)
- without a default it never shows the changed badge (`apps/web/src/components/switchRow.test.tsx`)
- with a default it shows the changed badge when different, and reset puts the default back (`apps/web/src/components/switchRow.test.tsx`)
- Settings switch look (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)
- every Settings tab frame carries the skin, and only the Security tab opts out (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)
- the Screens tab frame does not opt out (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)
- the stylesheet draws setting checkboxes as the shared switch and leaves table pickers and the opt-out alone (`apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1623_confirmation_prefs/migration.sql`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ChangedBadge.tsx`
- `apps/web/src/components/ConfirmationsCard.tsx`
- `apps/web/src/components/CountdownConfirm.tsx`
- `apps/web/src/components/InfoBanner.tsx`
- `apps/web/src/components/SaveBar.tsx`
- `apps/web/src/components/SwitchRow.tsx`
- `apps/web/src/components/Toast.tsx`
- `apps/web/src/components/Toggle.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/lib/confirmPrefs.ts`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/CommentThreadsSettings.tsx`
- `apps/web/src/pages/settings/DashDefaultFilterSettings.tsx`
- `apps/web/src/pages/settings/DashEmptyStateSettings.tsx`
- `apps/web/src/pages/settings/DashNumberFormatSettings.tsx`
- `apps/web/src/pages/settings/DataHubSettings.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/LoginPage.tsx`
- `apps/web/src/pages/settings/MailPolicy.tsx`
- `apps/web/src/pages/settings/MapSettings.tsx`
- `apps/web/src/pages/settings/MotionSettings.tsx`
- `apps/web/src/pages/settings/Notifications.tsx`
- `apps/web/src/pages/settings/OpenRecordSettings.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/styles/index.css`
- `apps/web/src/styles/settingsUi.css`
- `contracts/openapi.yaml`
- `db/sql/1623_confirmation_prefs.sql`
Tests:
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/components/confirmationsCard.test.tsx`
- `apps/web/src/components/settingsUi.test.tsx`
- `apps/web/src/components/switchRow.test.tsx`
- `apps/web/src/lib/appearance.test.ts`
- `apps/web/src/pages/settings/FieldPwaSettings.test.tsx`
- `apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-alerts-tab.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-confirmations-card.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-screens-tab.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-server-prefs.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-shared-components.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-switch-look.md`
- `docs/reference/settings-ui-coverage.md`
