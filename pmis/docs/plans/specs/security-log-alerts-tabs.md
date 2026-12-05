# FINAL-N2a item 2: Security log and alerts as one page with two tabs

Page `SecurityLogPage` at `/admin/security-log`; tab `?tab=alerts` shows the security alerts list. Each tab is the existing screen (`SecurityLog`, `SecurityAlerts`) unchanged, with the same API calls and rights. The alerts tab shows only to a System Admin, as the alerts menu entry did (`ADMIN_ONLY`); anyone else gets the log without tabs, and `?tab=alerts` falls back to the log.

Menu: the `logs.alerts` entry is removed; its open-alerts badge sits on the `admin.security_log` entry. `/admin/logs/alerts` redirects to `/admin/security-log?tab=alerts`. A saved menu layout that names `logs.alerts` simply has nothing to place.

No API, migration, setting, permission key or grant change. Tests: `securityLogPage.test.tsx`; `logs.test.tsx` and `e2e/logs.spec.ts` follow the single entry.
