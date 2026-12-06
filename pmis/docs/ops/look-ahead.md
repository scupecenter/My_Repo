# Look-Ahead Plan register (FT2-09, migration 8263)

The next few weeks of work of a site, activity by activity, with the constraint that could stop each one and whether it is ready.

- Key and module: `look_ahead`. Two approval levels, one record per site and day or window. Template: `TPL-LOOK-AHEAD`.
- Lists are editable in Settings > Dropdown lists: LookAheadHorizon, LookAheadConstraint, LookAheadReady.
- Links declared in Settings > Register links (not enforced until the orphan check):
- `contractor_record_id` -> `contractors` (label: contractor_name, team_name).
- `permit_record_id` -> `permits_hse` (label: permit_type, status).
- `procurement_record_id` -> `procurement` (label: po_wo_no, pr_no).
- `issue_record_id` -> `issues` (label: issue_no, issue_category).
- Permissions: the Matrix row is empty in the seed and no grant is seeded. The module key `look_ahead` is a new permission module, so the merge of this register is held for the owner's yes.
- Data reset: one part (`look_ahead`) in `data_reset_parts()`; plan row `look_ahead` (registers, project).
- Phones: the generic register form and list are responsive; nothing screen-specific.

## Design note

Benchmarked on the Last Planner look-ahead and Procore/Primavera look-ahead schedules: one row per activity per week window with planned dates, a constraint kind, who clears it and by when, and a ready / at risk / blocked flag. Constraints link to the existing Permits, Procurement and Issues registers. The horizon (2 to 6 weeks) is a Settings list. It reads no schedule data and writes none: the master schedule stays the source of truth for dates.

## Rollout

Applies to: a new register with its template, lists, Matrix row, side-menu entry, data-reset part and declared links. Does not apply: no workflow change, no dashboard card, no automation. New register starts hidden from everyone until the module is granted.
