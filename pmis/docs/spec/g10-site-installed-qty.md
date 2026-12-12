# G-10: the installed quantity of a site item

Migration 3900 (mirror db/sql/3900_wh_site_installed_qty.sql, same number and name). Nothing was run locally. CI is the gate.

## Problem
`warehouse_site_qty.installed` has existed since 0001 and nothing wrote it. It stayed 0 for every site and item, so installed against dispatched and required could not be read.

## What it does
- The installed quantity of a linked item is the value of that item in the approved As-Built record of the site (`as_built_records.quantities`, keyed by As-Built item code).
- The link is `as_built_items.warehouse_item_id` (owner answer Q74). Only active items with a link count. An item without a link adds no row.
- A value counts only when it is a plain non-negative number. Anything else is treated as no value.
- It is recomputed by trigger when the As-Built projection of a site is inserted, changed or deleted, and for all sites when an As-Built item changes its code, link or active flag.
- Items that lose their value (record deleted, link removed, item inactive) go back to 0. Required and dispatched are never touched.
- Existing data is filled once by the migration.

## Not changed
No new table, role, permission key or grant. The four functions are owned by the definer role, with no right for the application role. No contract or screen change.

## Where it is read
The materials flow (`GET /warehouse/materials-flow`, column Installed) takes the installed quantity of an item from this column, summed over the sites in the caller's Warehouse regions, when the Site Material Reconciliation register is not installed or not visible to the caller. When that register is present its figure stays the one shown (it counts by item description, a different source). `installed_included` is true when either source gives a figure. Test: `apps/api/test/wh-installed-flow.test.ts`.
