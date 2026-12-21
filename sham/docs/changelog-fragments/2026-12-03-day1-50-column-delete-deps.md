## 2026-12-03 (DAY1-50 stage 1): Dependency report in the column-delete dialog

**Changed**
- When opening the delete-column dialog in a register (Settings > Registers > Columns), a report of what depends on the column shows before writing the reason: the calculated columns mentioning it in their formula, the derivation rules reading it, the link triggers watching it, and whether it is in the current register template. Deletion or disabling itself does not change; the report informs and does not block (migration 1876).
