# Acceptance Tests & Commissioning register (G-2, migration 1131)

A result per site, sector and equipment: test type, measured value against the limits, pass or fail, retest of an earlier test, and the evidence. Limits and test types are lists in Settings.

- Key and module: `acceptance_tests`. Two approval levels, several records per site. Template: `TPL-ACCEPTANCE-TESTS`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`acceptance_tests`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Follow-ups named on this row: a failed result opens a snag, a pass closes the milestone gate, and the first-time pass rate joins the contractor performance report (G-7 reads the same contractor link). No permission change: no grant seeded, Matrix row empty. No security settings touched.
