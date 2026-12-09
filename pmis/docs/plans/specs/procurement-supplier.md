# Supplier company on the order (R-3 1a)

## Covered
- Optional `supplier_party_id` on the Procurement register (Order section): the order names its supplier company, so it is not typed again on every invoice.
- Entry validation with the same rule the invoices register uses (migration 406 pattern): the value must be an active company of the Contractors list (external_parties); empty values are dropped, not stored.

## Excluded
- No web picker change (the generic form accepts the company id; the existing invoice supplier options endpoint can back a picker later); no auto-fill target (procurement has no free-text supplier field); no new table, grant, permission or role change; no deployment.

## Connections checked
- Migration 406 invoice_links_rules() trigger pattern reused verbatim for procurement; external_parties is the single company list; no overlap with the order-based invoice match (#1953 touches finance-hub and RegisterDrawer, not procurement seeds or triggers).

## Docs
- Changelog fragment `2026-12-04-procurement-supplier.md`; HANDOVER row.

## Registers adjusted
- Procurement: one optional text field (Order section) plus its entry-validation trigger.

## Rollout
- Migration 4108 with its byte-identical db/sql mirror, additive and idempotent. The trigger validates entry-state writes only; existing records unchanged. Not run locally; CI is the first run.
