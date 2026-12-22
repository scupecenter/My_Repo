# Filters: related-record fields, recent filters, view folders (N-089)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- Related-record fields: the filter builder of the sites screen offers a "Related records" group: open, approved and returned register records of the site, and "Open records: <register>" for each enabled site-scoped register. They are number fields (eq, gt, between and the others), computed in SQL with a subquery on `register_records`, so the caller only counts the records the row-level rules let them read. No table or migration.
- Recent filters: the saved-views bar of every screen keeps the last 6 distinct filter states used on that screen in this browser (`pmis.recentfilters.<screen>`) and offers them in a "Recent filters" list. Nothing is sent to the server.
- View folders: when saving a view the person may type a folder name (kept in the view's filters under `_folder`, like `_columns_for`; the screens ignore it). When any view has a folder, a folder list filters the view tabs. A view with no folder shows under "All folders" only.
- No new setting: the three parts follow the rights the screen already checks.
- Tests: `lib/viewFolders.test.tsx` (web), `unified-filters.test.ts` "fields of the records related to the site" (API, CI only).

**Switch:** Settings > Screens > Interface > "On this device" > "View folders and recent filters" (`filter_folders`, on by default, per browser). Off hides the folder picker, the folder field when saving and the recent-filters list; views already in folders stay in the list. The related-record filter fields are filter choices and need no switch.
