# Small display features (items 16, 14, 3, 4, 1, 7)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.
Status: items 3, 4, 1 and 7 are in one draft PR off main (reports hub pieces); items 16 is merged, item 14 is in its own PR. Owner approval: relayed by main on 2026-11-27 and 2026-11-28 (the owner's voice).
Customer text: `docs/customer/display-extras.md`. Contract: no path change except item 7 (0.15.1903).
Status (checked against main 2026-12-04): only the copy-link switch (`copy_link`) is in `apps/web/src/lib/uiExtras.ts` on main; `chart_png`, `last_updated`, `relative_due` and `totals_row` have no code on main yet (no `lib/chartPng.ts` or `lib/columnTotals.ts`). Original status: in build, one draft PR per feature, stacked in the order below. Owner approval: relayed by main on 2026-11-27 and 2026-11-28 (the owner's voice).
Customer text: `docs/customer/display-extras.md`. Contract: no path change except item 7 (0.15.597).

## Shared mechanism
- `apps/web/src/lib/uiExtras.ts` holds the keys; `components/DisplayExtrasCard.tsx` (Settings > Screens > Interface > "On this device") lists them; text in `ui.extra_<key>` and `_hint`, English and Arabic.
- Switches are per device (local storage). Default on. They hide a feature, they never delete data. No permission is involved.

## Features
| Order | Item | Key | Where | Notes |
|---|---|---|---|---|
| 1 | 16 copy link | `copy_link` | `DrawerFrame` `link` prop, task and register drawers | Absolute address; clipboard with a textarea fallback. The reader still needs the right to see the record. |
| 2 | 14 chart PNG | `chart_png` | `EChart` wrapper, `lib/chartPng.ts` | 2x size, page background, named after the chart and the day. |
| 3 | 3 last updated | `last_updated` | `LastUpdated` in `PageHeader` | Reads the query cache, skips background query keys; the button refetches the page's data. |
| 4 | 4 due dates in words | `relative_due` | `RelDue` in `TaskGrid` and `TaskDrawer` | Colour bands: overdue red, 0 to 2 days amber, within a week blue, later quiet; finished tasks show none. |
| 5 | 1 totals row | `totals_row` | `lib/columnTotals.ts`, `RegisterGrid` `totals` prop | Loaded rows only; sum, average, count, min, max per column, remembered per register and column. |
| 6 | 7 private notes | (no switch) | `PrivateNotePanel` in `DrawerFrame` `note` prop, `private-notes` API, migration 1903 | One note per person and record, readable only by its author (door table, RLS, KEEP in the data reset plan). |

## Rules kept
Every icon button has a tip and an aria-label. Arabic RTL and English. No migration except item 7 (1903). Each PR has a vitest file and a Playwright spec (EN, AR, 390px).

## Not covered
Server-side totals, totals on tables without number columns, scheduled export.
