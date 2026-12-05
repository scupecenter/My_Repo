# I1: invoice-receipt match shown in the invoice form (derived, warn mode)

Spec note for PR #1953, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: I1: invoice-receipt match shown in the invoice form (derived, warn mode)
- Base branch: `main`
- Size: 19 files changed, 495 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3280_invoice_match_fields.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /invoice-match/:entity_id (`apps/api/src/finance-hub/finance-hub.controller.ts`)

## Contract paths added
- /finance-hub/invoice-match/{entity_id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (14): title, order, ordered, received, before, this, over_by, state_matched, state_over_billed, state_under_billed, state_no_order, state_no_baseline, state_received_not_visible, state_not_visible
- ar (14): title, order, ordered, received, before, this, over_by, state_matched, state_over_billed, state_under_billed, state_no_order, state_no_baseline, state_received_not_visible, state_not_visible

## Tests added
- invoice receipt match (I1, 0.15.3280) (`apps/api/test/invoice-match.test.ts`)
- answers no_order for an invoice without an order, and not_visible without the view (`apps/api/test/invoice-match.test.ts`)
- answers no_baseline when the order is unknown to the order reader (`apps/api/test/invoice-match.test.ts`)
- InvoiceMatchPanel (`apps/web/src/components/InvoiceMatchPanel.test.tsx`)
- shows the figures and the over-billed verdict (`apps/web/src/components/InvoiceMatchPanel.test.tsx`)
- shows nothing when the invoice is not visible (`apps/web/src/components/InvoiceMatchPanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3280_invoice_match_fields/migration.sql`
- `apps/api/src/finance-hub/finance-controls.service.ts`
- `apps/api/src/finance-hub/finance-hub.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/financeHub.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/InvoiceMatchPanel.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/3280_invoice_match_fields.sql`
Tests:
- `apps/api/test/invoice-match.test.ts`
- `apps/web/src/components/InvoiceMatchPanel.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-invoice-match.md`
- `docs/spec/invoice-receipt-match.md`
