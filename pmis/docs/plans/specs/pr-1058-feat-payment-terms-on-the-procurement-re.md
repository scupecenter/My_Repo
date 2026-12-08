# feat: payment terms on the procurement record fill the invoice due date (S5, mig 1021)

Spec note for PR #1058, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: payment terms on the procurement record fill the invoice due date (S5, mig 1021)
- Base branch: `main`
- Size: 7 files changed, 160 insertions(+)
- Class: Behavior-changing: touches apps/api, db
- Migration: 1021_payment_terms.sql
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
- payment terms (`apps/api/test/invoice-payment-terms.test.ts`)
- fills the due date from the received date plus the terms, or the invoice date when not received (`apps/api/test/invoice-payment-terms.test.ts`)
- never replaces a typed due date, and does nothing without terms or an order (`apps/api/test/invoice-payment-terms.test.ts`)
- a due date cleared later stays cleared (`apps/api/test/invoice-payment-terms.test.ts`)
- carries the payment terms column in the Procurement import template (tpl_columns default, 0095 in_template) (`apps/api/test/invoice-payment-terms.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1021_payment_terms/migration.sql`
- `db/sql/1021_payment_terms.sql`
Tests:
- `apps/api/test/invoice-payment-terms.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-payment-terms.md`
- `docs/reference/relations-map.md`
