# Security settings pages hidden from view-only roles (N-050)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Part of the security section. Migration 0893 (mirror `db/sql/893_security_settings_role_access.sql`), contract 0.15.893.

## What a view-only role sees

The pages of Settings > Security (Staff visibility, Log retention, DLP, Lock keys, Operational limits, Security alerts, Support access, New-device code, Passkeys) open today for anyone who may view `admin.settings` (a view grant, e.g. the Project Manager profile of the 0013 seed). These pages hold the security posture of the whole system, so a role that only views should not see them unless an admin says so.

With N-050 a page of the Security tab opens only for:

- a System Admin;
- a delegate holding `settings` edit (they manage these pages);
- a holder of an active assignment of an **allowed role**.

Everyone else is refused: the web hides the whole Security tab (tab strip, index card and sub-navigation) and shows a calm notice on a direct address, and the API answers 403 `module_forbidden` on the same pages' reads.

## The allowlist

The setting `security.settings_roles` holds `{"allowed_role_ids": []}` and is **empty by default**: no role is excepted, so every view-only role is blocked until a System Admin allows one under Settings > Security > Pages access. Changing the list asks for a reason and a step-up, checks If-Match, and is audited (`security_settings_roles_update` with before and after). Only a System Admin changes it (not a delegate): the list changes what every holder of a role can see.

The list is per role, not per page: the pages are one security surface and share one rule.

## The check

`app_may_view_security_settings()` (migration 0893) is the one rule; the API calls it in front of every security settings page read: `/settings/dlp`, `/settings/log-retention`, `/settings/security-alerts`, `/staff-registry/visibility`, `/settings/ops-limits`, `/settings/support-access`, `/settings/new-device-code`, `/settings/passkeys`. Writes keep their existing stricter checks (System Admin or the page's own admin rule, with a reason and a step-up). The database repeats the rule in `admin_set_security_settings_roles`, so a bug in the API cannot widen anyone's rights.

`GET /settings/security-locks` stays readable by every signed-in user: the share and export UI of every screen reads the two lock booleans (migration 0290), and they carry no configuration detail. The Alert rules page already required a System Admin and is unchanged.

## Nothing else changes

No new table (a settings row only), no grant or permission-grid change, no sign-in change. A role that may edit the settings keeps exactly what it had. Personal passkey enrolment (`/me/passkeys`) and the support doors (`/support-access`) are not settings pages and are untouched.

Tests: `pages/settings/SecurityPages.test.tsx` (allow a role, remove it again, tab hidden when `may_view` is false).
