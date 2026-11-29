# O&M Plan & Fault Tickets register (G-6, migration 1141)

Two kinds of row: a preventive-maintenance plan (interval in months, next due date) and a fault ticket (severity, status, spares used), both tied to the as-built serial and the warranty.

- Key and module: `om_tickets`. Two approval levels, several records per site. Template: `TPL-OM-TICKETS`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`om_tickets`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. In scope now as an addition (Ahmed: out of scope but yes, add it, 12:35:29). Links to As-Built, Contractors and the Warranty tracker (GR-4, link skipped until that register is merged; follow-up migration 1155 declares it). The next maintenance date feeds the expiry radar (14, 7, 1 days). Follow-ups named on this row: fault ticket SLA clock and auto-creating the next plan date after a completed visit. No permission change: no grant seeded, Matrix row empty. No security settings touched.
