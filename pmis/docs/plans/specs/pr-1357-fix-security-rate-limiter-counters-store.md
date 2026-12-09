# fix(security): rate limiter counters stored in the database (migration 1380)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Spec note for PR #1357, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(security): rate limiter counters stored in the database (migration 1380)
- Base branch: `main`
- Size: 36 files changed, 506 insertions(+), 185 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1380_rate_limit_store.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- rate limiter in the database (`apps/api/test/rate-limiter-db.test.ts`)
- allows N per window, reports the wait, and forgets after the window (`apps/api/test/rate-limiter-db.test.ts`)
- does not record a refused attempt, so a client that keeps trying does not extend its block (`apps/api/test/rate-limiter-db.test.ts`)
- survives a restart: a second limiter on the same database sees the first one\ (`apps/api/test/rate-limiter-db.test.ts`)
- lets exactly N of many parallel attempts through (`apps/api/test/rate-limiter-db.test.ts`)
- limits an address progressively: free failures, then a doubling wait capped at 60 s; successes do not count (`apps/api/test/rate-limiter-db.test.ts`)
- counts attempts still running as failures, so parallel attempts from one address cannot all pass the check (`apps/api/test/rate-limiter-db.test.ts`)
- is reachable only through the five doors: row security forced, no table right for the application role, EXECUTE on the doors (`apps/api/test/rate-limiter-db.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1380_rate_limit_store/migration.sql`
- `apps/api/src/auth/auth.service.ts`
- `apps/api/src/auth/password-reset.service.ts`
- `apps/api/src/auth/rate-limiter.ts`
- `apps/api/src/auth/session.guard.ts`
- `apps/api/src/exports/master-export.service.ts`
- `apps/api/src/invitations/invitations.service.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/me/notify-admins.service.ts`
- `apps/api/src/me/profile.service.ts`
- `apps/api/src/media/media.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/api/src/security/api-tokens.service.ts`
- `apps/api/src/security/csp-report.controller.ts`
- `apps/api/src/security/guest-access.service.ts`
- `apps/api/src/security/new-device.service.ts`
- `apps/api/src/security/passkeys.service.ts`
- `apps/api/src/security/support-access.service.ts`
- `apps/api/src/settings/login-page.service.ts`
- `apps/api/src/settings/ui-identity.service.ts`
- `contracts/openapi.yaml`
- `db/sql/1380_rate_limit_store.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/auth-login.test.ts`
- `apps/api/test/logs-p9.test.ts`
- `apps/api/test/new-device.test.ts`
- `apps/api/test/passkeys.test.ts`
- `apps/api/test/password-policy.test.ts`
- `apps/api/test/rate-limiter-db.test.ts`
- `apps/api/test/two-factor.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-rate-limit-store.md`
- `docs/changelog-fragments/2026-12-03-rate-limit-store-doors.md`
- `docs/ops/rate-limits.md`
- `docs/spec/heavy-rate-limits.md`
- `docs/spec/rate-limit-store.md`

## Done (verified 2026-12-09)

- migration 1380_rate_limit_store + db/sql mirror
- auth/rate-limiter.ts
- test/rate-limiter-db.test.ts (all 8 named cases in the file)
- docs/spec/rate-limit-store.md + docs/ops/rate-limits.md
- PR #1357 MERGED
