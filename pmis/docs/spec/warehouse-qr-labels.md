# More QR labels (WH-4, ENG-5)

Migration 1519 (mirror `db/sql/1519_ui_qr_labels.sql`), API 0.15.1519. Additive, display only.

## Built
- Setting `ui.features.qr_labels` (Settings > Screens > Records, second card, EN/AR, hover hints, saved with a reason and audited): `registers` (the register keys that show a label button on a record, one checkbox each, so any register can be turned on; default none) and `warehouse` (default false).
- Register record: a label button next to Duplicate when its register is ticked. The label shows the code (site code, else the short id), the register name, and the address of the record page.
- Warehouse items: a label button per row and one button for the items shown in the list (up to 60, one sheet each, printed together). The address opens the Items list on the item code (`/warehouse?tab=items&q=CODE`, which the list now reads).
- One shared component (`RecordQr`), same look and print rules as the site label. Nothing is stored or sent; scanning opens the ordinary page, so it gives exactly the rights the person already has. No new door, no grant.

## Not built, and why
- Per-serial labels and the bulk serial sheet: the app has no serial list screen yet (serials are typed in the quarantine exit and receipt forms and stored per movement). A label per serial needs a serial register or list to scan to.
- Tool label with calibration or expiry date, owner and region, and the tool record header (site, holder, last movement): needs the tool record fields and last-movement data in one place. Which register or table holds tools is a decision for the owner.
- Labels for company/contractor, vehicle, document, snag and task: the same button works once their record pages are chosen; they follow the register switch where they are registers.

## Not run
The SQL and the DB test (`ui-features.test.ts`) need Postgres and were not run locally.

## Tool label and tool header (this step)
Design: tools are the records of the existing Tools & Equipment register (`tools_equipment`, migration 0597: site, custodian, custody date, due kind, next due date, serial). No new table, endpoint or grant.
- Header: under the title of a tool record, site, holder (the custodian) and last movement.
- Last movement: the register keeps no movement history, so this is the custody date (the day the tool last changed hands). A fuller history needs a separate record of movements and is not built.
- Label: when the register `tools_equipment` is ticked in Settings > Screens > Records, the label of a tool shows the equipment number as its code, then the name, serial, the next calibration or inspection date (by the due kind), the owner (holder) and the region and site. Same button, same print rules.
- Still not built: per-serial labels and the bulk serial sheet (the app has no serial list to open from a scan).
