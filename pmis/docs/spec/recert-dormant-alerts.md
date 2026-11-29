# Recertification reminders, dormant-account alert and auto-disable, privilege-change alert (S-8 of the security review, migration 0909, contract 0.15.909)

Three connected protections for who has access, all in-app notifications or audited changes, built on the generic alert rules (0342).

## Alert rule kinds (Settings > Security > Alerts, notifications only)

- `role_assignment_old` {days 7..365, default 90}: fires once per working week for every current role assignment (valid_to empty or in the future) older than the days: the periodic recertification reminder. Audience: the System Admins. Placeholders: {{user}}, {{role}}, {{days}}.
- `account_dormant` {days 7..365, default 90}: fires once per working week for every active account with no sign-in for the days (a never-used account counts from its creation). Audience: the System Admins. Placeholders: {{user}}, {{days}}.
- Both follow the existing kinds: closed params checked by the database, EN and AR templates, deduped per rule, week and target (the assignment or the account), default link `/admin/users`.

## Privilege-change alert

Joining the System Admins group (group_members of the `is_system_admins` group) writes one in-app notification `security_admin_granted` to every other active System Admin at once, with the new member's name and a pointer to the audit log. No rule to configure; it cannot be turned off.

## Dormant-account auto-disable (Settings > Security > Dormant accounts)

Guarded setting `security.dormant_disable` = `{enabled: false, days: 90}`, off by default. Only a System Admin changes it, through `dormant_disable_state` and `admin_set_dormant_disable` (reason of 3+ characters, step-up, If-Match, change-only, days 7 to 365, audited `dormant_disable_update` with before and after), on the Dormant accounts page. While on, the daily job (`dormant_disable_run`, wired next to `alert_rules_run` in jobs.service) sets `status = 'disabled'` for every active account with no sign-in for the configured days, one audit row `dormant_account_disabled` per account. Break-glass accounts and System Admins are never disabled this way; re-enabling stays the manual audited action on the user page. The `account_dormant` alert rule only notifies; this switch is the one that disables.

## Data reset

No new table; the setting row is part of the settings kept by a reset.
