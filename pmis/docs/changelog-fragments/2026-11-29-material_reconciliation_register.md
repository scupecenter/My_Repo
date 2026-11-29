## GR-5: Site Material Reconciliation & Delivery (migration 1144)

### إضافة
- the Site Material Reconciliation and Delivery Confirmation register: issued versus installed versus returned per site with the variance and reason, and delivery confirmation at site (shortage, damage, proof, carrier).

### Rollout
- Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Warehouse, As-Built and the contract quantities (G-1) by link, standing rule decGRR; no stock movement is copied. Tolerance percent and variance reasons are Settings lists. Follow-ups named on this row: computing issued and installed quantities from warehouse movements and as-built rows (derived columns), and opening an incident from a damaged delivery. No permission change: no grant seeded, Matrix row empty. No security settings touched.
