# Setting history and restore (SL-4)

Migration 0940 (db/sql/940_setting_history.sql), contract 0.15.940. Additive only, no new table.

- **Data**: `setting_history(key, limit)` reads `audit_log` rows with `entity_type = 'setting'`. Keys that name a secret, token or password return nothing. Setting `settings.history` {enabled true, restore true, rows 20 (5 to 200)}.
- **Rights**: reading needs the Settings screen (`admin.settings` view). Restore and the switches need a System Admin (reason, step-up, If-Match, audited). Nothing widened.
- **Screen**: a History button on each Settings section lists the rows (who, when, why, field changes). Restore shows the difference first, then asks for a reason, and sends the setting's own save with the old values. The Security tab restores too, through the same save as the tab's own screen.
- **Settings**: Settings > Screens > History (switch, restore switch, rows shown). EN and AR, RTL.
- **Tests**: API `test/setting-history.test.ts`, web `settingHistory.test.tsx`, Playwright `e2e/setting-history.spec.ts` (EN/AR).
- **Not built**: restore of a setting that has no save of its own (9 keys), and restore of two schedules/catalogues whose audit rows are not setting rows (master_export.schedules, template_mapping.save) — see the coverage note below.

## Restore coverage (SET-PROP-9, 2026-12-04)

`SECTION_KEYS` holds 75 keys; `RESTORE_PATH` (`pmis/apps/web/src/lib/settingHistory.ts`) holds 64 after this change (38 before + 26 added:
imports.async_rows, imports.match, templates.change_notice, mail.notification_kinds, dashboard.finance_readers, pm.schedules,
expiry.radar, derive.rules, media.gallery, calendar.official_confirmed, load.historical_waiver, calendar.tentative_reminder_days,
dashboard.pipeline_variant, ui.features, ops.limits, recycle_bin.settings, data_reset.settings, dlp, integrations.outbound_enabled,
logs.retention, security.locks, security.download_locks, security_alerts, security.support_access, security.new_device_code,
security.passkeys — plus the two fixed paths imports.upload_policy and mail.policy, which answered 422 before). Each added key was verified
three ways: the fields the restore sends are exactly the fields the PUT takes (RESTORE_FIELDS, plus the field aliases in RESTORE_FIELD_MAP
and the read path in RESTORE_READ_PATH where the GET lives elsewhere), the PUT takes those fields with a reason and If-Match where the save
requires it (no If-Match is sent where the save takes none), and the audit row's before shares at least one of them — so `restoreBody`
builds a body the save accepts and the dialog shows a difference. The two new GETs the restore reads are GET /dashboard/pipeline-variant
and GET /settings/data-reset/settings; the DLP restore posts a new version (effective from the restore date, in Tripoli) instead of putting
one. The 11 keys without a path are listed with the exact reason in the comment above `SERVER_ONLY` in `settingHistory.ts`: 9 keys with no
save of their own (guarded or seeded rows read straight from the database); master_export.schedules (its PUT takes one schedule item and
its audit rows are export_schedule rows, not setting rows); and template_mapping.save (its POST takes a changes list and its audit rows are
template_mapping rows). No key was given a path its save cannot honour: a restore button that answers 422 is worse than no button.
