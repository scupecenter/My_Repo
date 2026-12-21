# GIS network layer (ISDP-08, migration 12308, contract 0.15.12308)

One hierarchy over the merged site map, tile map, route planner and QC geofence:
**project → network → site**, with each site's open/late tasks counted live.
No parallel map engine is added; `TileMap`/`SiteMap` still draw, `RoutePlanner`
still plans a visit day, and the QC geofence rules stay where they were.

## Providers and settings

Settings live in the map section of `ui.features` (Settings → Screens → Map),
saved with a reason, If-Match and an audit row like every interface feature:

- `gis_provider`: `osm` (the base, self-hosted OpenStreetMap tiles) or `google`.
  Google works only as the settings option of migration 9635: switched on by an
  admin, with the write-only admin-entered key, tiles/geocoding through this
  server. The browser never sees the key and never contacts Google.
- `gis_enabled`, `gis_layers_visible`, `gis_cluster_radius_px`,
  `gis_geofence_radius_m`, `gis_field_collection_enabled`,
  `gis_offline_enabled`, `gis_require_geofence`, `gis_max_accuracy_m`,
  `gis_notify_on_collection`, `gis_ai_draft_enabled` (off by default),
  `gis_route_max_stops`.

Layer definitions (`gis_layers`: networks, sites, tasks, geofence, routes,
field, custom) carry name EN/AR, default visibility, zoom range, opacity,
colour and order; an admin edits them through `PUT /gis/layers` with a reason.

## Data and relations

- `gis_networks` — one network of one project (`project_code`, plus
  `project_id` linked to `projects` when that table exists), kind, region,
  colour, optional GeoJSON geometry.
- `gis_site_assignments` — site ↔ network with a role (hub/node/leaf/gateway).
  A site joins only a network of its own project (when sites carry a project)
  and only inside the caller's regions.
- `gis_field_collections` — one captured field point per `client_id`
  (idempotent for the offline outbox), linked to network/site/task, with
  accuracy, distance to the site and the geofence verdict
  (inside/outside/unknown), reviewed by a person.
- `gis_ai_drafts` — AI/Ask draft readings of the live summary. A draft is
  approved or rejected by a person; approval applies nothing by itself.

All four tables are RLS-closed. Every read/write goes through the `gis_*`
SECURITY DEFINER doors, checked against the `sites` permission grid
(view/edit/approve/export; field collection also accepts `my_work` view) and
the caller's regions. The permission catalogue gains the `sites.gis` screen.
A network with no region is global: every viewer sees it (its sites still
region-filtered), but only an all-regions scope writes it, assigns or
unassigns its sites, or decides a draft anchored to it (or to no site or
network at all); a region-scoped editor writes only their own regions'
networks. Field review is state-guarded (pending → reviewed/accepted/
rejected, reviewed → accepted/rejected, decided is final, 409 on a second
decision), every overview summary counter honours `project_code`, a named
route network that is not visible answers 404, and the report CSV
neutralises spreadsheet formula prefixes (`= + - @`).

## Automation and notifications

- A site moving or changing status touches its networks (`gis_site_touch`), so
  dashboards never present a stale network as current.
- Field collection and network changes emit through the one central
  notification engine (`gis_field_collection`, `gis_network_change` catalogue
  kinds, off in every matrix channel until an admin switches one on).
- The overview summary (networks, assigned/unassigned sites, sites without
  coordinates, open/late tasks, pending/outside-geofence collections) is read
  live for the dashboard panel and the report export (`GET /gis/report`,
  JSON or CSV, `sites.export`).

## Navigation and field collection

- `GET /gis/route` orders a network's sites from a start point (device
  position in the field, map centre otherwise), late sites first when close,
  and returns the external navigation link only from the admin route-link
  template. Each site also links to OpenStreetMap for turn-by-turn.
- Mobile: Field mode gains a GIS capture card (kind, note, device point with
  accuracy). It queues in the existing encrypted field outbox as
  `gis_collection` and replays safely; the server re-checks rights, relations
  and the geofence, and refuses outside points when `gis_require_geofence` is on.

## API

`GET /gis/overview`, `POST /gis/networks`, `PUT /gis/networks/:id`,
`POST /gis/networks/:id/sites`, `DELETE /gis/networks/:id/sites/:siteId`,
`PUT /gis/layers`, `GET /gis/route`, `POST /gis/field-collections`,
`GET /gis/field-collections`, `POST /gis/field-collections/:id/review`,
`GET /gis/report`, `POST /gis/ai-drafts`, `POST /gis/ai-drafts/:id/decide`.
