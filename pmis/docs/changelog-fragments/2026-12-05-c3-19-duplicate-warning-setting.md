## 2026-12-05 (C3-19): duplicate warning became a column setting
**Addition**
- In Settings > Columns (registers) a new "Duplicate warning" column for each text column: when enabled, the record form and the saved record show a light warning if another live record in the same register has the same value. Warning only; it does not block saving and does not change any record.
- Pre-enabled for the three previous columns (PR number and PO/WO number in Procurement and PR number in Grid Power) and for numbers that identify one thing: Grid Power meter number, vehicle plate number, equipment number and serial number in Tools and Equipment, and invoice number in Invoices. The System Admin changes this from Settings.
**Change**
- The fixed list in code was removed: the server and the form read the column flag.
