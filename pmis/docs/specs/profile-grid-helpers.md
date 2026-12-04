# Permission profile grid helpers (N-043)

Status (checked against main 2026-12-04): not determined. This file names no identifier or path that can be checked in code; read it as a record of the decision or analysis.

The profile editor gets five helpers around the module x action grid. They only change which boxes are ticked before the save; the saved body and the rules of the save are the same as before.

- Search by module name or key; rows that do not match are hidden, ticked boxes are kept.
- Tick a whole row (All) and a whole column (the box in the column header, for the rows that are shown and allow that action).
- Start from another profile: copies that profile's grants into this editor (boxes this catalogue does not allow are dropped). Nothing is saved until the normal save.
- A line "Not saved yet: N added, M removed" compares the grid with the saved grants.
- "Used as the default profile of N roles" with a link to the Roles page, from the roles that name this profile.

No new endpoint, no migration, no permission change. English and Arabic.
