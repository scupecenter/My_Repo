# R-3 5a: warehouse receipt names its supplier invoice by declared link (stacked on #1952)

Spec note for PR #1980, extracted from the diff against its base branch (`feat/wh-p1-shipment-fields`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R-3 5a: warehouse receipt names its supplier invoice by declared link (stacked on #1952)
- Base branch: `feat/wh-p1-shipment-fields`
- Size: 11 files changed, 399 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 3700_r3w_warehouse_invoice_link.sql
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
- warehouse receipt names its supplier invoice (`apps/api/test/wh-invoice-link.test.ts`)
- declares the link, with the check off until the orphan report passes (`apps/api/test/wh-invoice-link.test.ts`)
- reads invoice_no from the linked invoice and refuses an unknown invoice and a non-id (`apps/api/test/wh-invoice-link.test.ts`)
- counts the link as the invoice number in the inbound completeness (`apps/api/test/wh-invoice-link.test.ts`)
- is required only while the Settings rule is on (`apps/api/test/wh-invoice-link.test.ts`)
- lists the rule in Settings > Register rules (`apps/api/test/wh-invoice-link.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3700_r3w_warehouse_invoice_link/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/3700_r3w_warehouse_invoice_link.sql`
Tests:
- `apps/api/test/global-setup.ts`
- `apps/api/test/helpers.ts`
- `apps/api/test/wh-invoice-link.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-r3w-warehouse-invoice-link.md`
