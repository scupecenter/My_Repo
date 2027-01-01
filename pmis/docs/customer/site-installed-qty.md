# Installed quantity of a site item

Warehouse, materials flow. The Installed column shows how much of an item is installed at a site: the value of that item in the site's approved As-Built record. Only items linked to an As-Built item count, and only plain non-negative numbers.

- The figure updates itself when the site's As-Built projection is added, changed or removed, and when an As-Built item changes its code, link or active flag. A removed value goes back to 0.
- Required and dispatched are not touched.
- When the Site Material Reconciliation register is installed and visible to you, its figure stays the one shown (it counts by item description, a different source).

Nothing here changes any record by hand; the column is computed.
