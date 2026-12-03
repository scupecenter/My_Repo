# Warehouse invoice link (R-3 5a)

## Covered
- Optional `invoice_record_id` on the Warehouse register (Shipment section) with a declared link to the Invoices register (label fields invoice_no + supplier; enforce off like every declared link until the operational switch-on). This closes the receipt side of the invoice loop and complements the order-based match of #1953.

## Excluded
- The typed `invoice_no` text stays as it is. A declared link on that text field was considered and rejected: the link mechanism matches record ids, so it would report every typed number as an orphan. No new table, no grant, no permission or role change; no deployment.

## Connections checked
- Declared-link mechanism (register_links, register_link_orphans matches ids); the field coexists with the shipment header fields of #1952 (invoice_no, Shipment section, sort 82; this field sorts 83); generic register form renders it without web changes.

## Docs
- Changelog fragment `2026-12-04-warehouse-invoice-link.md`; HANDOVER row.

## Registers adjusted
- Warehouse: one optional link field and one declared link, enforce off.

## Rollout
- Migration 4109 with its byte-identical db/sql mirror, additive and idempotent. Independent of #1952 (works before and after it merges). Not run locally; CI is the first run.
