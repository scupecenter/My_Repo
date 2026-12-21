# P5: one export entry point per level

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.
Levels: global (top bar: **Exports centre**, the whole-project and parts dialog), screen (the toolbar export of the current view), row (not an export). Removed duplicates: the Whole-project Export item in the Sites More menu (it opened the same dialog as the top bar) and the second view-export button in the Sites wide-grid toolbar (the page toolbar already carries it). Renamed: top bar "Export" is now "Exports centre" / "مركز التصدير" (`export.centre`). Scanned every screen with an export control: Register, My Work, Approvals, Site tasks, Site snags, Daily Plan (in its More menu since P10), Audit/System/Security logs, Dashboard: one screen-level export each, no change needed.

## Done (verified 2026-12-09)

quickCreate.test.tsx asserts the top-bar Exports centre and no second whole-project Export in Sites; i18n export.centre = "Exports centre" (en) with the ar key
