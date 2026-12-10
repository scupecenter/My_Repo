# Spec: settings gear on Users, Assignments and the log pages

- The shared `ScreenSettingsLink` gear sits in the page header of Users, Assignments and the log pages (System log, Field changes, Job runs, Mail delivery, Integrity runs) and opens the Settings section that governs the page.
- Pure navigation: a link with `screen=<key>` per page, no new setting, no migration, no API change.
- Tests: `settingsGearLogs.test.tsx` asserts every log page plus Users and Assignments shows its gear.
