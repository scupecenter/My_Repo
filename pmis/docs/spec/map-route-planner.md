# Route planner on the site map (N-081, migration 0863, contract 0.15.863)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Pick sites for a visit day, order them, and open the route as a map link. One build for the "team visit route" and the "daily crew route" requests.

## What the person does
- In the map list or on a site card, press "Add to route". A site without coordinates cannot be added (the button says why).
- The route panel shows the stops in order with the straight-line distance. Move a stop up or down, remove one, clear the route, or press "Nearest next" (keeps the first stop, then always the nearest; a simple order, not an optimiser).
- "Open map link" opens the route in the person's own map app or website. "Copy link" copies it. Stops without coordinates are left out of the link and the panel says so. The default link takes the first 10 stops.

## Setting
Settings > Screens > Map > "Route planner map link": empty uses the built-in default `https://www.google.com/maps/dir/{points}`, otherwise an https address containing `{points}` (replaced by `lat,lon/lat,lon`). Stored in the existing `ui.features` section `map` as the optional key `route_link_url` (migration 0863 patches `ui_features_seed()` and `ui_features_validate()` in place; a stored section without the key stays valid).

## Limits
Nothing is stored: the route lives on the screen only. No outside service is called by the server; the link opens in the person's browser. No permission or role change: the map shows only the sites the caller may already see.

## Tests
`lib/routePlan.test.ts`, `components/siteMap.test.tsx` (route planner), `pages/settings/MapSettings.test.tsx`, API `map-tiles.test.ts` (route_link_url refused values).
