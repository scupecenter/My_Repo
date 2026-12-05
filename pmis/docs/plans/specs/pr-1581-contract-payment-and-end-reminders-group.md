# Contract payment and end reminders, group membership end date (R13, R14, WH-15)

Spec note for PR #1581, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Contract payment and end reminders, group membership end date (R13, R14, WH-15)
- Base branch: `main`
- Size: 18 files changed, 768 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1532_contract_payment_end_reminders.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PATCH /:id/members/:userId (`apps/api/src/groups/groups.controller.ts`)

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (5): ends_on, set_end, set_end_title, end_hint, end_saved
- ar (5): ends_on, set_end, set_end_title, end_hint, end_saved

## Tests added
- contract_and_end_reminders (`apps/api/test/contract-end-reminders.test.ts`)
- is off by default and writes nothing (`apps/api/test/contract-end-reminders.test.ts`)
- is safe to repeat (`apps/api/test/contract-end-reminders.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/1532_contract_payment_end_reminders/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/groups/groups.controller.ts`
- `apps/api/src/groups/groups.service.ts`
- `apps/web/src/api/admin.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Groups.tsx`
- `contracts/openapi.yaml`
- `db/sql/1532_contract_payment_end_reminders.sql`
Tests:
- `apps/api/test/contract-end-reminders.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-r13-r14-contract-end-reminders.md`
- `docs/specs/ren-r13-r14-contract-and-end-reminders.md`
