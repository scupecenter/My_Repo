# fix(security): Idempotency-Key store kept in PostgreSQL (migration 1405)

Spec note for PR #1365, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(security): Idempotency-Key store kept in PostgreSQL (migration 1405)
- Base branch: `main`
- Size: 9 files changed, 84 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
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
- Idempotency-Key on register create (`apps/api/test/idempotency-doors.test.ts`)
- replay with the same key returns the first record and creates one; same key with another body is 422 (`apps/api/test/idempotency-doors.test.ts`)
- Idempotency-Key on site-draft decide (`apps/api/test/idempotency-doors.test.ts`)
- replay with the same key returns the first answer and decides once; same key with another action is 422 (`apps/api/test/idempotency-doors.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/sites/site-drafts.controller.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/sites.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/idempotency-doors.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-idempotency-register-create-site-decide.md`
- `docs/spec/idempotency-store.md`
