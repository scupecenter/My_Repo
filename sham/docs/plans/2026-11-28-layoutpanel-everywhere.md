# Layout panel on every remaining table screen (built)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The Layout panel (display options: size, alignment, density, wrap, zebra rows, group bar, reset, link to the organization defaults) now sits on every table screen. Columns stay in the column menu next to it, as on My Work, Sites and Archive.

Covered (new): Audit log, System log, Field changes log, and every screen built on `StandardTable` (Warehouse items, movements, stock and dispatch; Site documents, dismantle, activity, dispatch, applicability and master source tabs). Already covered before: Sites, Site (tasks), Daily plan, Library archive and media, Registers, My Work, Approvals.

Extended on 2026-12-03 (the unified-panel decision of 2026-11-27, DAY1-12): the Dashboard and Capacity now open the same panel too. Neither is a table, so the panel gained a generic Display source (`display` instead of `table`): the density radio and reset, stored in the screen's own browser prefs (`dash.prefs` as before, `capacity.prefs` new). The Dashboard's separate View menu (`DashViewMenu`) was removed; its hint texts moved into the panel.

Excluded: Messages and Inbox (cards and threads, not tables), Library forms (a list of cards with one search box, no columns), the registers' vertical layout (no table).

Settings: the panel's Display values follow the existing per-screen choice and the organization default (Settings > Screens > Tables); nothing new is stored. No migration.
