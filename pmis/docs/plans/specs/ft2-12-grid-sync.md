# FT2-12 Grid sync (مزامنة الشبكة)

Design: the state of a site's synchronisation with the public power grid is part of the GECOL power register (one record per site), next to the meter number and power-on date it already holds. Migration 8612 adds lists GridSyncStatus and GridSupplyKind and six optional fields in a Grid sync section: status, first sync date, last check date, supply type, contracted load (kVA), outages this month. Status, dates and outages are actual fields, so changes are kept in record history.

Reuses the register framework: Matrix, approval levels, template, import and export, data reset and phone entry are the register's own. No new table, grant, permission key or endpoint; nothing merge-held.

Tests: apps/api/test/grid-sync.test.ts (fields and list values present).
