# S2: date style, digits and first day of the week

Migration 2774, contract 0.15.2774. Stacked on the org time zone change (#2021).

Three new appearance dimensions: `date_style` (medium, numeric, iso), `digits` (auto, latin, arabic), `week_start` (default, sat, sun, mon).
The organization default is set in Settings > Identity. A personal choice is made in My profile > Appearance. Both use the existing appearance doors, lock and audit.
Defaults keep each screen as it was: `medium`, `auto`, `default`.

No table, no setting key, no permission, no role, no grant. `ui_pref_options()` and `ui_pref_defaults()` are patched in place.

## Coverage
Every date and time shown through the shared helpers (`fmtDate`, `fmtDateTime`, `formatInstantDay`) follows the choice: all former ad-hoc `toLocaleString`/`toLocaleDateString` date sites were converted (dashboard share, site activity, change log, matrix coverage, GECOL counts, recycle bin, web push, search index, kanban WIP, export schedules, warehouse, old versions, reconciliation, field, calendar feed, history dialog, media, batch review, imports and the rest).
The digit choice also reaches numbers, weekday names and short day labels (warehouse, register views, chart view, site master grid, week cycle, capacity, portal, S-curve, drafts bar, notification days). The first day of the week reaches the calendar grid.
Screens that showed the browser's own locale (no locale given) now show the organization time zone and the chosen style; this is the one visible change at the default setting.
Not covered, by design: `lib/x.ts weekStartOf` and `lib/weekCycle.ts` compute week boundaries for stored data and the work cycle (they must match the server), and the dashboard number-format setting keeps its own separator choice.
