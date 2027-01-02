# N-058: find and replace with preview and undo

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

No migration, no new API, no new table. Web only.

- What: a "Find and replace" button in the selection bar of a register list. A dialog picks one text field, the text to find and the replacement (match case, whole value only), shows every change before it is made, applies them and offers Undo.
- Mechanism reused: the normal record update (`PATCH /registers/{key}/records/{id}` with the version), so rights, validation, versions and audit stay the server's. Only the records the caller may edit inline (same rule as the grid: state allows edit, not locked, field not read only) are changed; the others are counted and left alone.
- Undo: writes the old values back on the newest version of each record. A record changed since is left as it is and counted.
- Excluded: number, date and list fields (their values are checked by type, so a text replace would be wrong), approved records (they need a new version, the existing change flow), a server-side bulk endpoint (one update per record keeps each audit row), a Settings switch (the button only appears for a selection of records the person may already edit).
