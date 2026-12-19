# Select to Chooser, part 7: Studio screens (no migration)

Data-driven single choices on the Studio screens use the one Chooser (`ChooserSelect`): same ids saved as before, type-ahead, keyboard, recents.

Done (15): Add task (milestone, comes after, comes before), Add milestone (place after), Add gate (after), Add column (after column, list, task, source field), Column type dialog (list), Studio task form (milestone, parallel task, gate move from and to), Studio lists (milestone filter).

Kept as native selects on purpose: short fixed lists (column type, input key, SLA start, status filter), they have a handful of known values.

Also: `Chooser` and `ChooserSelect` get a `disabled` prop (the input is disabled and the list does not open) for fields locked by a missing right; the lock logic itself is unchanged. Test helper `pickChooser` in `src/test/chooser.ts`.

Follow-ups (later parts): register screens, dashboard filters, alert rules, derive rules, SLA rules, document library, profile, warehouse, filter builder.
