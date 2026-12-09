# Layout panel on every remaining table screen (built)

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

The Layout panel (display options: size, alignment, density, wrap, zebra rows, group bar, reset, link to the organization defaults) now sits on every table screen. Columns stay in the column menu next to it, as on My Work, Sites and Archive.

Covered (new): Audit log, System log, Field changes log, and every screen built on `StandardTable` (Warehouse items, movements, stock and dispatch; Site documents, dismantle, activity, dispatch, applicability and master source tabs). Already covered before: Sites, Site (tasks), Daily plan, Library archive and media, Registers, My Work, Approvals.

Extended on 2026-12-03 (the unified-panel decision of 2026-11-27, DAY1-12): the Dashboard and Capacity now open the same panel too. Neither is a table, so the panel gained a generic Display source (`display` instead of `table`): the density radio and reset, stored in the screen's own browser prefs (`dash.prefs` as before, `capacity.prefs` new). The Dashboard's separate View menu (`DashViewMenu`) was removed; its hint texts moved into the panel.

Excluded: Messages and Inbox (cards and threads, not tables), Library forms (a list of cards with one search box, no columns), the registers' vertical layout (no table).

Settings: the panel's Display values follow the existing per-screen choice and the organization default (Settings > Screens > Tables); nothing new is stored. No migration.

## Done (verified 2026-12-09)

StandardTable.tsx; dash.prefs and capacity.prefs in web code; Settings > Screens > Tables. Note: DashViewMenu.tsx still exists on main but is imported nowhere (dead file; the menu itself is removed as planned)
