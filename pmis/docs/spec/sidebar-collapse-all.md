# Sidebar: collapse all / expand all (N-113)

Status (checked against main 2026-12-04): not confirmed. No code or test with a matching name was found; read the code for the current behavior.

- Two small buttons beside the menu search close or open every heading and sub-heading of the menu at once. They write the same saved list as the single heading toggles (`pmis.nav.collapsed`, this browser), so the choice survives a reload.
- The Home heading and the fixed Dashboard row are never collapsed. While the search box has text, the result list is shown as before.
- No new setting, no API, no migration. The page-section collapse/expand of the navigation gadgets is a separate control for the page body.
- Tests: `components/sidebar.test.tsx` (collapse all, expand all, remembered list).
