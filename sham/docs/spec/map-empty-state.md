# Empty map screens (SUP-15, DS-8 broken-check)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Review item 1.5: check what the map screens show when there is nothing to draw.

## Check
The site map (dashboard card and Sites, map layout) was checked with no site that has coordinates. Before: the map panel showed the empty sea background with no text, so the screen looked broken. The list layout and the "sites without coordinates" link already had text.

## Fix
When no site can be drawn, the map panel shows a status line first: "No site matches the filters." when the filters leave nothing, otherwise "No site on the map has coordinates yet. Use the list layout, or add coordinates in Site Master." EN and AR. The map, legend, filters and the no-coordinates link stay as they were.

## Not covered
The media map (`media-map-empty`) and the route planner already have their own empty text. The screen gate (`visual-gate.spec.ts`) keeps its screens; a map screen with no data is covered by the unit test `siteMap.test.tsx` because the demo data always has sites with coordinates.
