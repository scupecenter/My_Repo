# Training & Competency register (G-8, migration 1133)

Induction and certificates per person: type, issue and expiry date, certificate number. The staff registry person is a user field. The expiry date alerts through the expiry radar.

- Key and module: `training_records`. Two approval levels, several records per site. Template: `TPL-TRAINING-RECORDS`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`training_records`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. The expiry date feeds the expiry radar (30, 14, 7 days). Follow-up named on this row (needs the owner to confirm because it touches task assignment rules): refuse assigning a task to a person whose certificate is expired. No permission change: no grant seeded, Matrix row empty. No security settings touched.
