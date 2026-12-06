# Administrator idle timeout and two-factor-reset session revoke (S-9 of the security review, migration 0911, no contract change)

Two session protections for administrator accounts.

## Administrator idle timeout

A System Admin's session now ends after `session.admin_idle_minutes` minutes without activity, separate from the general `session.idle_hours` rule that still covers everyone else.

- New ops limit `session.admin_idle_minutes` (group `sessions`, unit minutes, default 480 = 8 hours, range 5 to 480) in `ops_limits_catalogue()`. The default keeps the current 8-hour behaviour until an administrator chooses a shorter timeout; a separate key lets it tighten without touching the general rule.
- New database function `session_idle_interval(uuid)`: the idle limit of a given account as an interval (minutes for a System Admin, hours otherwise, with admin membership read from the `is_system_admins` group).
- The session guard (`auth_self_session_ok`), the expiry logger (`sec_log_session_expired`) and the API session load (`session.service.ts` `load`) all read `session_idle_interval(s.user_id)`, so the enforced limit and the one the UI shows (the Settings > Sessions countdown) never drift apart. `SessionRow.idleMinutes` carries the per-account value to the response body.
- The limit is set in Settings > Sessions like every ops limit; the page is catalogue-driven, so the new key appears with its EN/AR label and hint without a form change.

## Two-factor reset signs the user out everywhere

`resetTwoFactor` (users.service) previously left the target's existing sessions alive: an account thief holding a session kept it even after the administrator reset the second factor. The reset now calls `sessions.revokeAll(user.id, admin, 'two_factor_reset')`, matching what a password change already does, and writes the count of ended sessions into the `two_factor_reset_by_admin` syslog entry. Deactivating an account already revoked all sessions; the reset was the gap.

## Data reset

No new table; the ops-limit value row is part of the settings kept by a reset.
