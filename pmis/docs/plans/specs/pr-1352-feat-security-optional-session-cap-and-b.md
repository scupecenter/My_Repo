# feat(security): optional session cap and browser binding, off by default

Spec note for PR #1352, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(security): optional session cap and browser binding, off by default
- Base branch: `main`
- Size: 25 files changed, 371 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1351_session_policy_options.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /sessions/revoke-all (`apps/api/src/me/me.controller.ts`)

## Contract paths added
- /me/sessions/revoke-all

## Schema models added
- none

## Settings keys referenced
- session.max_concurrent
- session.bind_device
- oplimits.unit_sessions
- oplimits.default
- oplimits.range

## Strings added (key names)
- en (8): session_limit, end_all, end_all_confirm, unit_sessions, session_max_concurrent, session_max_concurrent_hint, session_bind_device, session_bind_device_hint
- ar (8): session_limit, end_all, end_all_confirm, unit_sessions, session_max_concurrent, session_max_concurrent_hint, session_bind_device, session_bind_device_hint

## Tests added
- optional browser session binding (`apps/api/src/auth/session-policy.test.ts`)
- mints a separate secure HttpOnly cookie and accepts only the right proof on HTTP loads (`apps/api/src/auth/session-policy.test.ts`)
- keeps existing unbound sessions usable without the cookie (`apps/api/src/auth/session-policy.test.ts`)
- gives a replaced session a specific signed-out notice without returning user data (`apps/api/src/auth/session-policy.test.ts`)
- does not query for a malformed token (`apps/api/src/auth/session-policy.test.ts`)
- unlimited stays unbound; cap replaces oldest live sessions and audits each replacement (`apps/api/test/session-policy.test.ts`)
- starts unlimited and unbound, saves a cap and binding, then resets both (`apps/web/src/pages/settings/opsLimits.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1351_session_policy_options/migration.sql`
- `apps/api/src/auth/session.guard.ts`
- `apps/api/src/auth/session.service.ts`
- `apps/api/src/me/me.controller.ts`
- `apps/api/src/me/my-sessions.service.ts`
- `apps/api/src/ops/ops-limits.ts`
- `apps/web/src/api/client.ts`
- `apps/web/src/api/profile.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.profile.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Login.tsx`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/settings/OpsLimits.tsx`
- `contracts/openapi.yaml`
- `db/sql/1351_session_policy_options.sql`
Tests:
- `apps/api/src/auth/session-policy.test.ts`
- `apps/api/test/session-policy.test.ts`
- `apps/web/src/pages/settings/opsLimits.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-session-policy.md`
- `docs/spec/session-policy.md`
