# Account lockout and sign-in windows as operational limits (migration 4005, contract 0.15.4005)

Owner decision 2026-12-04 (hardcoded-constants sweep): four numbers that sat in the sign-in SQL join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `lockout.failures` (5, 3..20): wrong passwords in a row, and wrong two-factor codes in a row, that lock the account. `auth_local_result` (009), `auth_totp_note_failure` (032).
- `lockout.minutes` (15, 1..1440): how long the account stays locked. Same two functions.
- `lockout.known_ip_days` (90, 0..365): while locked, the correct password is still accepted from an address the account signed in from within this many days (`auth.service.ts` login, `user_sessions` history), so an attacker who knows an identifier cannot keep a victim locked out with repeated wrong passwords. Every other locked attempt gets the same 401 whether the password was right or wrong, neither extends the lock nor resets the counter, and still counts for the per-address progressive and per-identifier limiters. 0 turns the rule off. A victim signing in only from new addresses stays locked until the lock expires.
- `signin.pending_minutes` (5, 2..30): life of a half-finished sign-in. `auth_pending_create` (068), `auth_passkey_challenge_create` (293).
- `totp.enrol_minutes` (10, 2..60): life of a started two-factor setup. `auth_totp_begin_enrol` (068), `auth_totp_self_pending_secret` and `auth_totp_self_confirm_enrol` (043).

Edit path is the existing one: `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, min and max per key, audit row `ops_limits_update`). No new table, key or route.
The migration patches each live function definition in place and refuses to run if the text it replaces is not found exactly once. The one-minute and six-minute fresh-proof windows stay in code (protocol, not policy).
The lock messages in the sign-in screens no longer state "15 minutes" (en and ar), since the value is now editable.
Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
