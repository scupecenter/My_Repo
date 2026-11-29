# HSE Leading Indicators register (GR-3, migration 1136)

One row per safety walk, observation card or toolbox talk, with category, action and due date. Indicators are computed from these rows.

- Key and module: `hse_indicators`. Two approval levels, several records per site. Template: `TPL-HSE-INDICATORS`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`hse_indicators`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Permits & HSE and Incidents (lagging) by link, standing rule decGRR. Follow-ups named on this row: the indicators (observations per site, open actions, days without injury) as a derived endpoint and a dashboard card; a scheduled walk calendar. No permission change: no grant seeded, Matrix row empty. No security settings touched.
