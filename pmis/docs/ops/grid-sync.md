# Grid sync (FT2-12, migration 8612)

Grid sync is tracked in the GECOL power register, in the section Grid sync: status (list GridSyncStatus), first sync date, last check date, supply type (list GridSupplyKind), contracted load in kVA and outages this month.

- Use it with the meter and power-on dates of the same record to see the whole path from request to a synchronised site.
- Status, dates and outages are actual fields: each change is kept in the record history.
- Lists are edited in Settings > Dropdown lists. Register columns, form rules and show-when rules are edited in Settings > Register columns.
- Permissions, template, data reset and the radar are the register's own. No grant or permission key is added.
