# Site Material Reconciliation & Delivery register (GR-5, migration 1144)

Two kinds of row per site: a reconciliation (issued, installed, returned, variance and reason) and a delivery confirmation (received, shortage, damage, proof, carrier). Tolerance and reasons are Settings lists.

- Key and module: `material_reconciliation`. Two approval levels, several records per site. Template: `TPL-MATERIAL-RECONCILIATION`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`material_reconciliation`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Warehouse, As-Built and the contract quantities (G-1) by link, standing rule decGRR; no stock movement is copied. Tolerance percent and variance reasons are Settings lists. Follow-ups named on this row: computing issued and installed quantities from warehouse movements and as-built rows (derived columns), and opening an incident from a damaged delivery. No permission change: no grant seeded, Matrix row empty. No security settings touched.
