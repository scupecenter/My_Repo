# R-3 5a: the supplier invoice of a warehouse receipt is a declared link (migration 3700, contract 0.15.3700)

Stacked on #1952 (warehouse inbound P1, migration 3240), which adds the typed `warehouse.invoice_no`. Merges after #1952, then retargets to main.

## What
- `warehouse.invoice_record_id`: optional field, a declared link (`register_links`) to the Invoices register, `enforce = false` until Settings > Register links turns the check on after the orphan report. Gives the generic picker, the Related records panel on both sides, the orphan report and the filters.
- While a receipt names an invoice, `invoice_no` is read from the invoice, so the two never disagree. The 3240 completeness counts the link as the invoice number. Old receipts keep their typed number; the retro import still fills `invoice_no`.
- Only a receipt (PL or OPEN) may name an invoice (`receipt_only`). The invoice must be a current, not voided Invoices record the caller can see (`invoice_not_found`, `invalid`).
- Settings > Register rules: `warehouse.invoice_link_required` (default off).

## Reuse
`register_links` (0409), the 0430 rules screen, the 3240 trigger and completeness. Trigger `a_wh_invoice_link` fires before 3240's `b_wh_inbound_rules`.

## Not changed
No table, no grant, no permission key, no RLS. The order-based invoice match of #1953 is separate and unchanged.

## Tests
`apps/api/test/wh-invoice-link.test.ts` (own database `TEST_DATABASE_URL_R3W`, CI only).
