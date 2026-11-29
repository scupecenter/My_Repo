# Settings page help (SL-12)

Migration 1041 (db/sql/1041_settings_help.sql, byte-identical mirror), contract 0.15.1041. Additive. No table, no endpoint, no permission change.

- **Checked first**: `lib/screenSettings.ts` already maps a screen to its Settings section (the gear link). The new list reads that map the other way and adds a few extra screens per section.
- **New**: `ui.features` section `settings_help` {descriptions, where_used} (both default true) in Settings > Screens > Interface. `components/SettingsSectionHelp.tsx` renders under the section buttons in `TabFrame`, so every section of every tab is covered. Texts are `settingshelp.desc_<tab>_<section>` (EN/AR).
- **Display only**: links are plain navigation; the target screen applies its own rights.
- **Tests**: `lib/settingsHelp.test.ts` (every section has a description in EN and AR), Playwright `e2e/settings-help.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built**: per-person hiding, descriptions of single fields.
