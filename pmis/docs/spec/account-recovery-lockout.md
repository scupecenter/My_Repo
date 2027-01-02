# Account recovery, lockout and admin unlock (SEC27-04, migration 12310, contract 0.15.12310)

Completes the existing email reset (0162), temporary lockout (009/032, settings in 4005) and admin temporary-password reset. Nothing is duplicated: one recovery state on `local_credentials`, one settings document (`ops.limits`, Settings > Security > Limits), the central notifications unit, the configured SMS channel, the existing two-factor check and the existing rate limiter.

## Channels (each switchable on the Limits screen)

- **Email** `recovery.email_enabled`: one-time link as before, lifetime `recovery.link_minutes` (30, 5..120), SHA-256 hash only, token in the URL fragment only.
- **Mobile** `recovery.sms_enabled`: one-time 6-digit code to the registered mobile through the configured SMS channel (Settings > Alerts > Outbound), lifetime `recovery.code_minutes` (10, 2..60). Only a keyed HMAC bound to the identifier is stored; the code is sent directly, never queued in a delivery payload and never logged.
- **Admin** `recovery.admin_enabled`: another admin (global `users edit`, step-up, reason, delegate limits as for a password reset) issues a one-time 6-digit code shown once (`POST /users/{id}/account-recovery`); it also works for a System Admin account. The person confirms with their email + the code.

One active recovery per account: issuing a code clears the link and the other way round; one issue per account every 2 minutes. Self-service stays closed to System Admins, M365, break-glass, suspended and disabled accounts. The public answer is the same 202 whether the account exists, is eligible, the channel is off or the per-identifier limit was hit; confirm failures are the same 422 `invalid_code`.

## Limits and delay (Limits screen)

`recovery.request_ip_limit` (10), `recovery.request_identifier_limit` (3), `recovery.request_window_minutes` (60), `recovery.confirm_ip_limit` (20), `recovery.code_attempts` (5, wrong codes burn the code and count toward the lockout). Failed confirms from one address wait progressively longer: `recovery.delay_base_seconds` (2) doubling to `recovery.delay_max_seconds` (60), answered 429 with `Retry-After`.

## Lockout and unlock

Temporary lock as before (`lockout.failures`, `lockout.minutes`, known-address rule), opening by itself when the minutes pass. `lockout.permanent_failures` (0 = off, must exceed `lockout.failures` when set) locks permanently after that many failures in a row, by password or two-factor; the known-address rule never bypasses it and wrong passwords while locked count toward it without extending the temporary lock. `POST /users/{id}/unlock` (another admin, `users edit`, step-up, reason) clears a temporary or permanent lock and both failure counters. `lockout.notify_admin` tells the System Admins about a permanent lock.

## Completion, extra factor, audit

Completion by any channel sets the password under the same policy, ends every session and pending sign-in, mails and notifies the owner in-app and, with `recovery.notify_admin`, the System Admins; a lock in force is not cleared. With `recovery.require_extra_factor` on, an account with two-factor enrolled must also present a TOTP or recovery code (the existing check, so replay and failure rules apply). Audit, security log and system log record channel, attempts and sessions ended, never the link or code.
