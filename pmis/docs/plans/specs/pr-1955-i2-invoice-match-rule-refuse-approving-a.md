# I2: invoice match rule, refuse approving an over-billed invoice (off by default)

Spec note for PR #1955, extracted from the diff against its base branch (`build/wh-i1-invoice-match`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: I2: invoice match rule, refuse approving an over-billed invoice (off by default)
- Base branch: `build/wh-i1-invoice-match`
- Size: 9 files changed, 162 insertions(+)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 3290_invoice_match_rule.sql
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
- invoice over-receipt rule (`apps/api/test/invoice-match-rule.test.ts`)
- is off by default on the Invoices register (`apps/api/test/invoice-match-rule.test.ts`)
- is listed in the rules catalogue and has its override function (`apps/api/test/invoice-match-rule.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3290_invoice_match_rule/migration.sql`
- `apps/api/src/finance-hub/finance-controls.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `contracts/openapi.yaml`
- `db/sql/3290_invoice_match_rule.sql`
Tests:
- `apps/api/test/invoice-match-rule.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-invoice-match-rule.md`
- `docs/spec/invoice-match-rule.md`
