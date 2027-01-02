# Settings UI redesign (UX-9): consolidated chain, countdown wired, save UX per tab

Spec note for PR #1904, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings UI redesign (UX-9): consolidated chain, countdown wired, save UX per tab
- Base branch: `main`
- Size: 139 files changed, 2534 insertions(+), 346 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021355_confirmation_prefs.sql, 202701021356_settings_defaults.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/settings/settings-defaults.controller.ts`)

## Contract paths added
- /settings/defaults

## Schema models added
- none

## Settings keys referenced
- admin.settings
- documents.marks
- integrations.outbound_enabled
- common.save
- as.save
- cal.tentative
- threads.enabled
- threads.enabled_note
- comments.threads
- threads.notify
- threads.notify_note
- ui.guard_settings
- custreg.site_scoped
- custreg.multiple
- ddf.enabled
- ddf.banner
- des.na_label
- des.empty_actions
- dnf.grouping
- dnf.arabic_digits
- dhs.badge
- dr.run_title
- dr.run
- tstd.display_wrap
- tstd.display_zebra
- tstd.display_groupbar
- tstd.display_rangeedit
- docs.lib.mandatory
- docs.lib.active
- docs.lib.expiry
- and 128 more

## Strings added (key names)
- en (37): home, group_core, group_experience, group_administration, group_missing, goals_title, goals_note, goal_on_time, goal_approvals, goal_notified, goal_look, goal_data, goal_records, goal_who_sees, goal_brand, stars_title, stars_empty, star, unstar, attention_title, attention_empty, recent_title, recent_empty, recent_all, val_on
- ar (37): home, group_core, group_experience, group_administration, group_missing, goals_title, goals_note, goal_on_time, goal_approvals, goal_notified, goal_look, goal_data, goal_records, goal_who_sees, goal_brand, stars_title, stars_empty, star, unstar, attention_title, attention_empty, recent_title, recent_empty, recent_all, val_on

## Tests added
- settings defaults (contract 0.15.1391) (`apps/api/test/settings-defaults.test.ts`)
- lists a setting after its first save with the shipped value, and flags it changed or back at its default (`apps/api/test/settings-defaults.test.ts`)
- is refused without the Settings screen right (`apps/api/test/settings-defaults.test.ts`)
- show_confirmations and confirm_countdown: in the options, defaulted, chosen personally, validated, defaulted by the organization (`apps/api/test/ui-identity.test.ts`)
- ConfirmationsCard (server profile) (`apps/web/src/components/confirmationsCard.test.tsx`)
- defaults: on, 5 seconds, no changed badge (`apps/web/src/components/confirmationsCard.test.tsx`)
- turning confirmations off is saved to the profile, shows the badge, and reset puts it back (`apps/web/src/components/confirmationsCard.test.tsx`)
- the countdown length is chosen and reset to 5 (`apps/web/src/components/confirmationsCard.test.tsx`)
- the preview dialog opens with OK counting and closes with Cancel (`apps/web/src/components/confirmationsCard.test.tsx`)
- FormDialog highRisk (`apps/web/src/components/highRiskDialog.test.tsx`)
- OK counts down, Cancel has the focus, then OK turns red and submits (`apps/web/src/components/highRiskDialog.test.tsx`)
- the length comes from Settings; 0 turns the wait off (`apps/web/src/components/highRiskDialog.test.tsx`)
- a normal dialog never waits (`apps/web/src/components/highRiskDialog.test.tsx`)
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
- high-risk countdown (Settings redesign): the run OK stays disabled for the set seconds after the phrase matches, then turns red (`apps/web/src/pages/dataReset.test.tsx`)
- and 24 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021355_confirmation_prefs/migration.sql`
- `apps/api/prisma/migrations/202701021356_settings_defaults/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/settings-defaults.controller.ts`
- `apps/api/src/settings/settings-defaults.service.ts`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settingsDefaults.ts`
- `apps/web/src/components/ChangedBadge.tsx`
- `apps/web/src/components/ConfirmationsCard.tsx`
- `apps/web/src/components/CountdownConfirm.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/InfoBanner.tsx`
- `apps/web/src/components/LabelPicker.tsx`
- `apps/web/src/components/SaveBar.tsx`
- `apps/web/src/components/SwitchRow.tsx`
- `apps/web/src/components/Toast.tsx`
- `apps/web/src/components/Toggle.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/lib/confirmPrefs.ts`
- `apps/web/src/lib/controlChanges.ts`
- `apps/web/src/lib/settingsStars.ts`
- `apps/web/src/lib/unsavedGuard.tsx`
- `apps/web/src/lib/useCountdown.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/AlertSettings.tsx`
- `apps/web/src/pages/settings/ArchiveSettings.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CommentThreadsSettings.tsx`
- `apps/web/src/pages/settings/CompanyDocumentTypes.tsx`
- `apps/web/src/pages/settings/CompanyOnboardingItems.tsx`
- `apps/web/src/pages/settings/CompanyScoreSettings.tsx`
- `apps/web/src/pages/settings/ContractorPerfThresholds.tsx`
- `apps/web/src/pages/settings/ContractorRules.tsx`
- `apps/web/src/pages/settings/CurveSource.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/DashDefaultFilterSettings.tsx`
- `apps/web/src/pages/settings/DashEmptyStateSettings.tsx`
- `apps/web/src/pages/settings/DashNumberFormatSettings.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/DataHubSettings.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/DeriveRules.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/DocumentMarksSettings.tsx`
- `apps/web/src/pages/settings/DuplicateRows.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/ForecastMethod.tsx`
- and 44 more
Tests:
- `apps/api/test/settings-defaults.test.ts`
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/components/confirmationsCard.test.tsx`
- `apps/web/src/components/highRiskDialog.test.tsx`
- `apps/web/src/components/settingsUi.test.tsx`
- `apps/web/src/components/switchRow.test.tsx`
- `apps/web/src/lib/appearance.test.ts`
- `apps/web/src/pages/dataReset.test.tsx`
- `apps/web/src/pages/labels.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/p4c.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.test.tsx`
- `apps/web/src/pages/settings/LinkTriggers.test.tsx`
- `apps/web/src/pages/settings/settingsLayout.test.tsx`
- `apps/web/src/pages/settings/settingsRowDefaults.test.tsx`
- `apps/web/src/pages/settings/settingsSaveBar.test.tsx`
- `apps/web/src/pages/settings/settingsSwitchSkin.test.tsx`
- `apps/web/src/pages/settingsRedirects.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-alerts-tab.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-confirmations-card.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-defaults.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-high-risk-countdown.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-layout.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-other-tabs.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-phase5.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-savebar.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-screens-tab.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-server-prefs.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-shared-components.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-switch-look.md`
- `docs/changelog-fragments/2026-12-02-settings-ui-countdown-wired.md`
- `docs/changelog-fragments/2026-12-02-settings-ui-row-defaults.md`
- `docs/reference/settings-ui-coverage.md`
- `docs/specs/ux9-settings-redesign.md`
