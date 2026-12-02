# S22: the organization number format (settings deep review item 22)

Status: built. Migration `3914_display_numbers` (mirror `db/sql/3914_display_numbers.sql`), contract 0.15.3914, setting key
`display.numbers` in the existing settings table.

## Why
Plain figures were formatted screen by screen: the thousands separator everywhere, Latin digits on the charts even in Arabic, a
different dash for a missing figure on every table. The review asks for one organization number format shared by the dashboard and
the tables, with the dashboard keeping its own choice as the more specific one.

## What
The setting `display.numbers` holds three choices; every default is the behavior the screens had before, so nothing changes until a
value is saved:

- **Thousands separator** (`grouping`, default on): 12,345 with it, 12345 without.
- **Arabic-Indic digits** (`arabic_digits`, default off): on, every figure uses Arabic-Indic digits (١٢٣); off, each screen keeps the
  digits it always used (the charts keep Latin digits in Arabic, as before).
- **Not-available word** (`na_label`, default empty): the word shown for a figure that is not available; empty keeps each screen's
  own dash. At most 20 characters.

Settings > Screens > Number format is the card. Everyone signed in can read the format; changing it takes the settings edit right,
a reason, the version (If-Match) and the step-up, and is audited (`display_numbers_update`). A non-admin sees the card read-only.

## How the screens follow it
`Shell` feeds the saved setting into `lib/numberFormat.ts` (`fmtOrgNum`, `orgNa`). The rewired figures are the plain counts and
quantities: the charts (`ChartView`, its own `fmt` still wins), the register pivots, the site master grid selection sum, the site
dispatch figures, the warehouse stock and reorder figures. The dashboard keeps its own choice (Settings > Screens > Dashboard,
ui.features `dash_number_format`): a dashboard with no own choice follows the organization format, whose defaults are exactly the
old dashboard look.

## Out of scope / unchanged
Money keeps its own formatters (amounts are not plain numbers). Dates and times are item 19's format preferences. The dashboard's
own number-format card is unchanged. No new table or column (the key lives in the existing settings table), no role or permission
change. Grants: the two definer functions are owned by `pmis_definer` with `EXECUTE` granted to `pmis_app` (the 2771 pattern).
