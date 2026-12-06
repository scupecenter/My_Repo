# Equipment cost (DB-F5)

- Migration 1055: Tools and equipment fields `purchase_cost`, `purchase_currency` (list Currency), `purchase_date`; Invoices field `equipment_id`, declared in `register_links` (generic picker, Related records panel on both sides, orphan report, filters). Not tied to a site, not enforced.
- `GET /finance-hub/budget` adds `equipment`: items with a purchase cost or a linked invoice: purchase cost, invoiced (current, not Cancelled linked invoices), total. Another currency is flagged, not converted.
- Reader rules: the Tools and equipment register view and regions for the items; the Invoices regions for the invoices (the report already needs the Invoices view). No permission change.
- Finance hub: "Equipment cost" table under the budget table, each item links to its record.
- Actual cost of site and party lines is unchanged: the equipment table is separate (an item has no site).
- Contract 0.15.1060. SQL runs in CI only.
