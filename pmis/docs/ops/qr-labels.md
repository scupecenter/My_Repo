# QR labels and scan to open (ENG-5)

- Off by default. A System Admin turns it on in Settings > Registers > QR labels. Every save needs a reason and a step-up, checks the version (If-Match) and is written to the audit log.
- Choices: which registers get a label (tools and equipment to begin with), labels on warehouse items, names on the label, and the label size (small, medium, large).
- While it is on: a QR icon appears in the header of a record of a chosen register and on each warehouse item row. It opens a sheet to print or to copy the link. The site label (already there) uses the same sheet.
- The code is the ordinary page address of the record (`/registers/<register>/records/<id>` or `/warehouse?q=<code>`). It is drawn in the browser. Nothing is stored, no token is added, and a scan gives only the rights the person already has. A signed-out phone is asked to sign in first.
- Scan to open: the scan button on the Warehouse Items tab and on the list of a chosen register reads a code with the phone camera (or a hardware scanner types it). A code of this application opens its page. Any other text (a barcode, a serial, an item code) is used as the search word. An address of another site is never followed.
- Rights: the only new rights are EXECUTE on `qr_labels_json()` and `admin_save_qr_labels()` for the application role. No table, no existing role, row-level rule or grant changes.
- Rollback: switch the setting off. Printed labels keep working as ordinary links.
