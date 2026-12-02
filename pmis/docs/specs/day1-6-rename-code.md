# DAY1-6: Rename code (UI and code only)

Owner decision 2026-11-25: Site 360 is now Site Master. The database names were renamed in 0157/0158. This item removes what was still visible or in web code: the sidebar entry "Site 360°" is now "All sites" (EN, AR "كل المواقع"; the group above it is already Site Master), and the web sends the saved-view and filter screen keys `site-master-<menu>`. No database rename, no migration. The server still accepts `site360-<menu>` for one release, and the old Settings links `site360` and `site360-columns` still redirect.

Excluded: API paths `/site360` (kept as aliases), database objects.
