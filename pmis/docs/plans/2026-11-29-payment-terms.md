# Payment terms on the Procurement record (S5, part 2)

`invoices.due_date` was always typed. The order it pays now carries the terms.

- New optional number field `procurement.payment_terms_days` (migration 1021, section Order).
- The existing invoice trigger (`invoice_links_rules()`, patched in place like 0430) fills `due_date` when it is empty, on a new invoice or when the invoice had no due date before: received date (else invoice date) plus the terms. A typed date is never replaced; a date cleared later stays cleared. No new engine, no permission change.
- The due-date alerts (0408) and the Finance hub overdue count read the filled date as before.
- Not covered: the Procurement import template has no terms column yet (follow-up); invoices without an order link are unchanged.
- Test: `apps/api/test/invoice-payment-terms.test.ts`.
