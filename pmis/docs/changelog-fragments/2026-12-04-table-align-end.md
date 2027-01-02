## 2026-12-04: Aligning table text to the end

### Added
- The "Text alignment" option in tables now accepts "End" alongside "Start" and "Center". Row text and column headings move together. The organization default is in Settings > Screens > Tables, and the personal choice is in the layout panel.

### Changed
- Migration 4990 modifies `admin_set_table_display` to accept the new value. No new table, permission key, or settings key. Previously saved values work as they were.
