# Table batch 9 (StandardTable rollout)

Moves three read-and-act tables from raw `<table>` to `StandardTable`, so they get the shared search, column menu, CSV export of the view and the phone card layout.

| Screen | Key | Table testid | Row testid |
|---|---|---|---|
| Settings > Recycle bin | `recycle-bin` | `rb-table` | `rb-row-<id>` |
| Settings > System health, job runs | `health-jobs` | `health-jobs` | `health-job-<name>` |
| Logs > Online sessions | `online-sessions` | `sessions-table` (wrapper `sessions-list`) | `asession-<id>` |

Row testids, action testids (`rb-restore-*`, `rb-blocked-*`, `session-end-*`) and dialogs are unchanged. No permission, lock or API logic changed.

Left on raw tables on purpose: edit grids (KanbanWip, CompanyDocumentTypes, Notifications matrix) and dynamic-column reports (DataQuality). ExportSchedules is left for a separate pass because it sits next to the export lock.

Tests: existing recycleBin, SystemHealth, healthBands and logs tests pass; `tableBatch9.test.ts` guards the three screens; `cardScreens.test.ts` guards the screen keys.
