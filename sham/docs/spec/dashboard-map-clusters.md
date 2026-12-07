# Map pin clustering and colour legend (spec, dashboard item 11 of the 20-item list)

Status: built in this PR (no migration, no endpoint, no setting). Works on the map tiles view (`components/TileMap.tsx`, Settings > Screens > Map).

## Requirement
Map pin clustering and a status colour legend at low zoom.

## Behaviour
- Below zoom 12 (city scale; `CLUSTER_BELOW_ZOOM` in `lib/tileMapCluster.ts`) the sites that fall in the same 44 px screen cell become one cluster: a count, the colour of the majority, a red ring when any site of it is late. A cell with one site stays a pin. A click on a cluster zooms in two levels on it. From zoom 12 on every site is its own pin, as before.
- At the same low zoom a colour legend (colour, label, number of sites) is drawn in the corner of the map. It uses the colours and labels of the map's existing legend (status, stream or milestone, as the person chose "colour by").
- Everything is computed in the browser from the sites the map already loads (`GET /dashboard/site-map`); no new endpoint, table, permission or setting.

## What is reused
The tile map, its view maths (`lib/tileMap.ts`), the marks and colours of `lib/siteMap.ts` and the categories of the existing legend. The outline map (ECharts) keeps its own legend and is unchanged.

## Tests
Web: `lib/tileMapCluster.test.ts` (grouping, majority colour, late count, pins from zoom 12, off-screen sites) and `components/TileMap.test.tsx` (cluster and legend in the component).
