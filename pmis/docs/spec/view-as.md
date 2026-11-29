# View as (N-092, view-as part, migration 0905, contract 0.15.905)

A System Admin views the workspace exactly as another user sees it: read-only, everything audited. Settings > Security > View as.

## Rules

- Start: System Admin only, a reason (3+ characters) and a step-up (`POST /settings/view-as/start`, audited `viewas_start`). The target is an active user other than the caller. A second view-as while one is in force on the session is 409 `invalid_transition`.
- While in force: the request transaction runs with the target as the acting user (`user_sessions.view_as_user_id`, set only by `viewas_start` / `viewas_end`; a trigger refuses every other change), so every list, page and figure follows the target's own rights and regions. Every non-safe method is 403 `view_as_read_only`; only the two view-as routes and signing out write. The two view-as routes themselves run with the admin as the acting user, so start and end always name the admin.
- The shell shows a banner on every screen with the target's name and the End door; `GET /auth/session` reports `view_as`.
- End: `POST /settings/view-as/end` (audited `viewas_end`); none in force is 409. Signing out ends the session and with it the view-as.
- Attribution: start and end name the admin; every audit row in between carries the session id (0.10.0), which names the view-as in force.
- No permission change: the target's rights are borrowed for reads, never altered. No new table (two columns on `user_sessions`).

## Data reset

No new table; the columns ride `user_sessions`, which a reset treats as it always has.
