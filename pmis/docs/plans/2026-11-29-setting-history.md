# Setting history and restore (SL-4)

Migration 0940 (db/sql/940_setting_history.sql), contract 0.15.940. Additive only, no new table.

- **Data**: `setting_history(key, limit)` reads `audit_log` rows with `entity_type = 'setting'`. Keys that name a secret, token or password return nothing. Setting `settings.history` {enabled true, restore true, rows 20 (5 to 200)}.
- **Rights**: reading needs the Settings screen (`admin.settings` view). Restore and the switches need a System Admin (reason, step-up, If-Match, audited). Nothing widened.
- **Screen**: a History button on each Settings section lists the rows (who, when, why, field changes). Restore shows the difference first, then asks for a reason, and sends the setting's own save with the old values. The Security tab is view only.
- **Settings**: Settings > Screens > History (switch, restore switch, rows shown). EN and AR, RTL.
- **Tests**: API `test/setting-history.test.ts`, web `settingHistory.test.tsx`, Playwright `e2e/setting-history.spec.ts` (EN/AR).
- **Not built**: restore of Security settings; restore of a setting that has no save of its own.
