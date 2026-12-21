# Permission profile grid helpers (N-043)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The profile editor gets five helpers around the module x action grid. They only change which boxes are ticked before the save; the saved body and the rules of the save are the same as before.

- Search by module name or key; rows that do not match are hidden, ticked boxes are kept.
- Tick a whole row (All) and a whole column (the box in the column header, for the rows that are shown and allow that action).
- Start from another profile: copies that profile's grants into this editor (boxes this catalogue does not allow are dropped). Nothing is saved until the normal save.
- A line "Not saved yet: N added, M removed" compares the grid with the saved grants.
- "Used as the default profile of N roles" with a link to the Roles page, from the roles that name this profile.

No new endpoint, no migration, no permission change. English and Arabic.
