# Guests: close GET /dashboard/alerts-strip (FINAL-D3)

Spec note for PR #1458, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Guests: close GET /dashboard/alerts-strip (FINAL-D3)
- Base branch: `main`
- Size: 6 files changed, 39 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, contracts
- Migration: none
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
- keeps the staff alerts strip closed to a guest, and leaves the client strip and the other dashboard reads open (`apps/api/test/guest-access.test.ts`)
- answers the staff alerts strip to an admin and to an internal user, as before (`apps/api/test/guest-access.test.ts`)

## Files
Code:
- `apps/api/src/auth/guest-routes.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/guest-access.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-guest-strip-lock.md`
- `docs/reference/relations-map.md`
- `docs/spec/guest-strip-lock.md`
