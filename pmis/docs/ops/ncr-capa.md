# NCR / CAPA register (GR-2, migration 1135)

A formal non-conformance: source, root cause, owner, due date, corrective and preventive action, verification of closure and a repeat flag. The lists and the SLA days are in Settings.

- Key and module: `ncr_capa`. Two approval levels, several records per site. Template: `TPL-NCR-CAPA`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`ncr_capa`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends existing registers by link (standing rule decGRR): Quality, Incidents, Contractors and Lessons Learned are linked; the older registers keep their own fields (the free-text corrective action of incidents stays and is not removed). Follow-ups named on this row: NCR counts in the contractor assessment, and closing an NCR proposes a Lessons Learned entry. No permission change: no grant seeded, Matrix row empty. No security settings touched.
