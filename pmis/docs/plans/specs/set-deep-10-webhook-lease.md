# SET-DEEP-10: the webhook claim lease in Settings; the user-state TTL kept hard

Settings deep review item 10. Migration 1634 (mirror `db/sql/1249_webhook_lease_limit.sql`), contract 0.15.1634.

## Goal

Two timers were numbers in the code: the lease under which the worker claims due webhook deliveries (2 minutes) and the user-state cache (60 seconds).
The lease becomes an operational limit; the user-state cache stays in the code, with the reason recorded.

## The lease: webhooks.lease_seconds

The worker claims due webhook deliveries under a lease (`outbound_claim`: a crashed worker holds its claims for the lease before another run can take
them). One key `webhooks.lease_seconds` in `ops_limits_catalogue()` (group `system`, unit `seconds`, default 120, range 30 to 900), patched in place,
anchored, idempotent. `outbound_claim` reads `ops_limit('webhooks.lease_seconds')` instead of the literal (patched in place, idempotent). The write door
stays `admin_set_ops_limits`: System Admin only, a reason, a step-up, If-Match, audited `ops_limits_update`. No new table, door, grant or permission.

Not the lease, so not touched: the retry waits of a failed delivery (1 then 5 minutes in `outbound_mark`) are the backoff of one delivery; the claim
batch size stays an argument of `outbound_claim`.

## The user-state TTL: kept hard, and why

`auth/user-state.service.ts` caches admin membership, assignment presence and the must-change flag for 60 seconds (ADR 0002 section 5). This TTL is the
revocation-lag budget of admin and assignment changes, a security invariant, not a policy number: every change made through this API drops the entry at
once, so the 60 seconds is only the worst case for changes made outside the API. A setting would let a longer lag be switched on without the code review
a security invariant needs, so it stays in the code; the decision is recorded here and in a comment at the constant.

## Out of scope

Other claim or lock timeouts (the advisory locks of the jobs are try-locks without a wait), and the delivery retry backoff above.
