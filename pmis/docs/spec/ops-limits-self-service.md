# Password reset and self-service attempt caps as operational limits (migration 4007, contract 0.15.4007)

Owner decision 2026-12-04 (hardcoded-constants sweep): ten numbers in the API join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- Password reset ("forgot password"): `reset.request_per_ip` 10, `reset.request_per_identifier` 3, `reset.confirm_per_ip` 20, `reset.window_minutes` 60 (`password-reset.service.ts`).
- Per person per minute: `self.password_change_per_minute` 10, `self.email_change_per_minute` 5, `self.phone_change_per_minute` 5, `self.email_verify_resend_per_minute` 3, `self.email_verify_per_minute` 10, `self.two_factor_per_minute` 10 (`auth.service.ts`, `profile.service.ts`).

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Counters stay in memory in the API process, as before.
The reset link lifetime (RESET_MINUTES, 30) is not part of this change.
Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them. API tsc not run locally.
