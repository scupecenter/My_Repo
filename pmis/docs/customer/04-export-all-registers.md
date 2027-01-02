# Downloading every register

1. Open the Exports page (or the Export button of a register list).
2. Choose "Export" and pick the parts. The list shows only the parts you hold the export permission for. It now includes five more registers: Car Dispatcher, Financial Advances, Incidents, Lessons Learned and Invoices.
3. Leave the parts empty for a full workbook. Each register is written on its own sheet. The header is in row 1 and the columns are the register's template columns.
4. "Export current view" on any register list downloads that list with its filters and chosen columns.
5. Only records in the regions of your export permission are written. Voided records are left out of a full export. Personal columns are never written.

Rules that did not change:

- The permission is the export permission of the register's own module. Financial Advances and Invoices need the finance permission. Until the owner grants it, only a System Admin can export them.
- Settings and configuration are never exported.
- The Deliverables part arrives with its own register.
