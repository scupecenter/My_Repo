# Rate limit counters in PostgreSQL (S-4 of the security review, migration 1380, no contract change)

The in-memory sliding windows of `RateLimiter` (`apps/api/src/auth/rate-limiter.ts`) move to one table, `rate_limit_events` (key, kind `hit` or `fail`, `at_ms`). No Redis, no new service.

- Owner decision 2026-11-30: store the limiter state in the existing PostgreSQL database, limits configurable in Settings. The limit values stay where they are (Settings > Security > Limits: `login.*`, `rate.*`); no new setting and no changed default.
- Behaviour is the same: sliding window per key, refused attempts not recorded, progressive sign-in wait (free failures, doubling wait, cap), parallel sign-in attempts counted as failures until they end.
- What changes: counters survive an API restart and are shared by several API processes; each check is atomic per key (advisory lock); `hit`, `progressiveWait`, `progressiveFail` and `reset` are async.
- Failures are recorded outside the request transaction. If the database cannot be read, the route answers a server error (it does not run unlimited).
- Cleanup: expired rows of a key on its next check; everything older than 24 hours once a minute.
- Out of scope: the Idempotency-Key store, and every other security setting and permission.

## Layer 2 (migration 1460, recut 2026-12-09): the door rule on the definer functions

- 1380 carries the definer layer itself (row security forced, the pmis_definer policy, no table right for the application role, the five SECURITY DEFINER functions, the data-reset coverage).
- 1460 is tighten only on top of it: `rl_reset` and `rl_sweep` run only inside the signed job context (via = job with a job name; the API signs it as `rate_limit_reset` / `rate_limit_sweep`), a bare session is refused; `rl_hit` and `rl_fail_add` keep their EXECUTE grant with a grant-gate reason (pre-login counters, no actor to check).
- Signatures, ownership, grants and behaviour are unchanged from 1380.


## Access (hardening)
Row security is on and forced on `rate_limit_events`. The application role (`pmis_app`) has no right on the table. The limiter reaches it only through five definer functions with EXECUTE for `pmis_app`: `rl_hit`, `rl_fail_state`, `rl_fail_add`, `rl_reset`, `rl_sweep` (the pattern of the Idempotency-Key store, 1406). This also satisfies the RLS coverage check without touching `tools/rls-allowlist.txt`. The table is KEEP in the data reset plan (transient state, no site data). `rl_reset` can wipe every window; it was already possible with the earlier plain grant.
