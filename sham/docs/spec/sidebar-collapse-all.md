# Sidebar: collapse all / expand all (N-113)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

- Two small buttons beside the menu search close or open every heading and sub-heading of the menu at once. They write the same saved list as the single heading toggles (`pmis.nav.collapsed`, this browser), so the choice survives a reload.
- The Home heading and the fixed Dashboard row are never collapsed. While the search box has text, the result list is shown as before.
- No new setting, no API, no migration. The page-section collapse/expand of the navigation gadgets is a separate control for the page body.
- Tests: `components/sidebar.test.tsx` (collapse all, expand all, remembered list).
