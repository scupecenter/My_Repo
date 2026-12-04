# Setting history and restore (SL-4)

Migration 0940 (db/sql/940_setting_history.sql), contract 0.15.940. Additive only, no new table.

- **Data**: `setting_history(key, limit)` reads `audit_log` rows with `entity_type = 'setting'`. Keys that name a secret, token or password return nothing. Setting `settings.history` {enabled true, restore true, rows 20 (5 to 200)}.
- **Rights**: reading needs the Settings screen (`admin.settings` view). Restore and the switches need a System Admin (reason, step-up, If-Match, audited). Nothing widened.
- **Screen**: a History button on each Settings section lists the rows (who, when, why, field changes). Restore shows the difference first, then asks for a reason, and sends the setting's own save with the old values. The Security tab is view only.
- **Settings**: Settings > Screens > History (switch, restore switch, rows shown). EN and AR, RTL.
- **Tests**: API `test/setting-history.test.ts`, web `settingHistory.test.tsx`, Playwright `e2e/setting-history.spec.ts` (EN/AR).
- **Not built**: restore of Security settings (view only by design); restore of a setting that has no save of its own; restore where the save's GET and PUT do not share one path, or the GET returns fields the strict PUT rejects — see the coverage note below.

## Restore coverage (SET-PROP-9, 2026-12-04)

`SECTION_KEYS` holds 75 keys; `RESTORE_PATH` (`pmis/apps/web/src/lib/settingHistory.ts`) holds 38 after this change (21 before + 17 added:
media.geotag, export.unattended, notifications.escalation, access_request.texts, comments.threads, contractors.performance,
warranty.default_months, registers.structure_change, capacity.plan, finance.budgets, dashboard.snapshot_weekday,
dashboard.forecast_method, dashboard.curve_source, dashboard.custom_widgets, dashboard.flow, dashboard.tab_activities,
dashboard.target_policy). Each added key was verified three ways: the GET returns a version and only fields the PUT takes (besides the
server-only fields), the PUT takes those fields with a reason and If-Match, and the audit row's before shares at least one of them — so
`restoreBody` builds a body the save accepts. The 37 keys without a path are listed with the exact reason in the comment above `SERVER_ONLY`
in `settingHistory.ts`, in three groups: the 9 Security keys (view only by design, each HAS its own save); 9 keys with no save of their own
(guarded or seeded rows read straight from the database); and 19 keys whose save exists but cannot be used by this restore mechanism as it
stands (GET returns fields the strict PUT rejects, the audit row's before does not share a field with the GET, or GET and PUT live on different
paths). The general unblocker for the strict-PUT cases is a per-key field list for the restore body (RESTORE_FIELDS), or a GET that returns
only the save's fields; the path-mismatch cases need a GET on the save's path (or a PUT on the read's path). No key was given a path its save
cannot honour: a restore button that answers 422 is worse than no button.
