# Table text alignment: End

Source: owner request 2026-12-04, "column header alignment option (center, left, right), the same as the data rows, set in Settings".

## What exists (reused)
- The Display option `align` of the table standard (`data-talign` on the table container, set by `displayAttrs`). It took `start` or `center` and the stylesheet already moved the data cells and the header rows (band, group and column rows, and plain `th` headers) together for `center` (owner request 2026-11-26).
- Organization default: Settings > Screens > Tables (setting `table.display`, audited, If-Match). Personal choice: the Layout panel of each screen, kept per user and screen and in saved views.

## What changes
- `align` takes a third value, `end`: the right edge in English, the left edge in Arabic (the same logical meaning as `start`, which is the left edge in English and the right in Arabic). Left and right are therefore `start` and `end` and follow the language.
- The stylesheet gets the same rules for `[data-talign='end']` as for `center`: data cells, column headers, group bands, plain `th` headers and flex cells. The row number column and the first Site ID column keep their place.
- One setting moves headers and rows together. There is no separate header option.
- Layout panel and Settings > Screens > Tables show Start, Center and End.
- Migration 4990 changes `admin_set_table_display` in place so the server accepts `end`. The saved-view schema and the contract enum accept it too.

## Limits
- No table, no new route, no permission key, no new Settings key (the existing key accepts one more value).
- A stored `start` or `center` reads as before. An older client keeps working.
