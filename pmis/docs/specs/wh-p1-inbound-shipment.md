# Warehouse inbound chain P1: shipment fields on a receipt

Contract 0.15.3240, migration 3240 (mirror db/sql/3240_wh_inbound_shipment.sql, same number and name). Setting `warehouse.inbound`, ON by default
(warehouse exception: optional additive fields). Nothing was run locally. CI is the gate. The structure follows the usual inbound chain (shipment, invoice,
transport document, parts of a shipment), not any sample file.

## What it does
A receipt (register `warehouse`, record type PL or OPEN) gets optional fields: `shipment_no`, `invoice_no`, `bol_awb_no`, `ship_date`, `parent_receipt_id`,
`is_retro` and the derived `inbound_status` (`complete` or `incomplete`).
- Nothing is refused for missing data. A receipt with empty fields saves, submits and enters stock. Only a wrong format is refused (text over 60 characters,
  a parent that is not a visible receipt).
- Retro entry (Ahmed, Dec 2): most data is from before the system. `is_retro` marks such a receipt. It changes no rule. The fields are ordinary register
  fields, so the register import and the bulk edit fill them like any column.
- Split shipments (decision Q3): a parent shipment is a receipt. Each part is a receipt with its own pallets that names the parent in `parent_receipt_id`.
  One level: a part cannot be a parent, a parent cannot become a part, a receipt is not its own parent. Roll-up totals come with P2 (shipment view, migration 3250).
- Complete means every field of the setting `required` (default shipment_no, invoice_no, bol_awb_no) is filled. The report reads the setting now, so a change shows at once.

## Permission (nothing is widened)
No new table, role, permission key or table grant. Fields ride the existing register save (create, entry holder and region checks). The trigger
`wh_inbound_rules` is SECURITY DEFINER like `wh_order_rules`; a parent must be a receipt the caller may read (row-level security function `app_region_read`).
`wh_inbound_report` is SECURITY INVOKER, so row-level security of the register applies. The setting is written only by `admin_set_wh_inbound` (System Admin or an
all-regions delegate of `settings` edit, reason, If-Match, step-up, one audit row `wh_inbound_update`).

## Interface
SQL: `wh_inbound_cfg()`, `wh_inbound_missing(data, required)`, `wh_inbound_state()`, `admin_set_wh_inbound(body, reason, version)`, `wh_inbound_report(site, limit)`.
API (apps/api/src/warehouse-inbound): `GET/PUT /warehouse/inbound/settings`, `GET /warehouse/inbound/report`. Web: Settings > Columns > Warehouse (card). EN and AR.
Numbering: `shipment_no` is typed. It can follow the shared numbering engine (ENG-20) when that is on main; nothing here depends on it.

## New objects
No table. One setting (`warehouse.inbound`). Seven register fields. Trigger `b_wh_inbound_rules` and function `wh_inbound_rules()`. EXECUTE to pmis_app on
`wh_inbound_state()`, `admin_set_wh_inbound()`, `wh_inbound_report()` (the admin_set_* convention). No new permission key.
