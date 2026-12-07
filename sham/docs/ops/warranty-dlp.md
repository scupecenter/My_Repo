# Warranty / DLP Tracker register (GR-4, migration 1137)

Per site (defects liability) and per as-built serial (equipment warranty): the start date is PAC by default, FAC ends the period. The end date is computed from start and months by the expiry radar view; a claim is linked to the supplier or contractor and to the snag.

- Key and module: `warranty_dlp`. Two approval levels, several records per site. Template: `TPL-WARRANTY-DLP`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`warranty_dlp`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Start basis is a Settings list (default PAC). Months by scope type and contractor are rows of the register itself (months field) and the next follow-up adds the Settings table of default months. Follow-ups named on this row: auto-create the site counter when PAC is approved; as-built serial rows created from the as-built register. No permission change: no grant seeded, Matrix row empty. No security settings touched.
