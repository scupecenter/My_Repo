# Link-fill rule proposals (automation review item 1)

## Covered
- The link-fill engine (0772) ships seeded empty; the review asks for proposed rules as inactive rows. First proposal seeded: when an invoice is approved, the order it links to learns the invoice number (approved invoice -> order invoice number). The order had no field for it, so procurement gains the optional `invoice_no` (text, not required, not in the list). The fill writes only into an empty field (0772 semantics) and never overwrites. The rule is seeded is_active = false: it fires only after the owner switches it on in Settings.

## Excluded
- The other proposed rules wait: receipt-note dates to the order needs a target-field decision on procurement, and the acceptance rule waits on #967. No new table, no grant, no permission or role change; no deployment.

## Connections checked
- 0772 fill semantics (writes empty fields only, is_active gate, Settings editor with reason/If-Match/audit); the invoices -> procurement link (0408); no open PR seeds fill rules.

## Docs
- Changelog fragment `2026-12-04-link-fill-rule-proposals.md`; HANDOVER row.

## Registers adjusted
- Procurement: one optional field. Invoices: one inactive fill-rule proposal on its existing order link.

## Rollout
- Migration 4282 with its byte-identical db/sql mirror, additive and idempotent; the rule is inert until enabled. Not run locally; CI is the first run.
