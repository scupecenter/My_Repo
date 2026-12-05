# Item 12: contract end date drift check and quiet-time/digest tests (draft)

Spec note for PR #1619, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 12: contract end date drift check and quiet-time/digest tests (draft)
- Base branch: `main`
- Size: 5 files changed, 86 insertions(+)
- Class: Behavior-changing: touches apps/api, db
- Migration: 1580_contract_end_drift.sql
- Contract (`contracts/openapi.yaml`): unchanged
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
- quiet time and the digest (`apps/api/test/alerts-quiet-drift.test.ts`)
- a snoozed person is in quiet time (so the digest and radar mail wait, 0583); the policy digest hour gates the digest (`apps/api/test/alerts-quiet-drift.test.ts`)
- contract end drift (1580) (`apps/api/test/alerts-quiet-drift.test.ts`)
- reports a party whose two stored contract end dates differ and nothing when they agree (`apps/api/test/alerts-quiet-drift.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1580_contract_end_drift/migration.sql`
- `db/sql/1580_contract_end_drift.sql`
Tests:
- `apps/api/test/alerts-quiet-drift.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-item12-contract-end-drift.md`
