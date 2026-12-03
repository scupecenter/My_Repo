# Site Leases & Landlord Relations register (GR-8, migration 1139)

Lease terms with start, end and renewal dates and status, and the relationship rows: landlord complaints, community objections and access disputes. Complaint types and alert days are Settings lists. Dates and status only; there are no payments here.

- Key and module: `site_leases`. Two approval levels, several records per site. Template: `TPL-SITE-LEASES`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`site_leases`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Acquisition and Permits by link (standing rule decGRR), Stakeholder Directory (G-9) is linked. Renewal date feeds the expiry radar (90, 30, 7 days). Not included by decision: rent payments. Follow-up named on this row: auto-escalate a dispute to the Issue Log. No permission change: no grant seeded, Matrix row empty. No security settings touched.
