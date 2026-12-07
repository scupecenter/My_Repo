# Spec: Google Maps as a second map provider (MAPS-GOOGLE-PROVIDER)

Status: built (migration 8900, contract 0.15.8900). Owner decision: Google Maps in addition to the local OpenStreetMap map, both live side by side, nothing deleted.

## Design
- **Setting**: `ui.features` section `map`, key `google` (Settings > Screens > Map > Google Maps). Same guarded save as the rest of the section: reason, If-Match, one audit row. The validator and seed are patched in place by the migration (no rebuild). Keys: `enabled` (off), `default_provider` (osm|google), seven feature switches, `tier` (free|paid), four monthly caps (0 = none), `alert_percent`, `hard_stop`, `region`.
- **Key**: server environment `GOOGLE_MAPS_API_KEY` only (config.ts). Not in the repo, the database, a response or a log. The settings screen shows only "set" or "not set". The owner adds it through a private link and restarts the API.
- **Server proxy**: `apps/api/src/maps`. The browser never contacts Google, so the page security policy (`img-src 'self'`) is unchanged. Routes: `GET /maps/google/status|usage|geocode|reverse|places/autocomplete|places/:id|route|tiles/:layer/:z/:x/:y`. Fixed hosts, no redirect, timeout, answers trimmed to the fields used, minimal field masks.
- **APIs**: Geocoding (address and reverse), Places API (New) autocomplete and details with a session token per search, Routes API (no live traffic) for road routing, Map Tiles API 2D (roadmap, satellite) with a cached session. Street View is a link (no key).
- **Limits**: per-feature monthly caps counted in the API process; hard stop = 429; alert flag at the percent; shown to admins at `GET /maps/google/usage`. Google Cloud quotas are the real ceiling (documented).
- **Linked to the existing data**: the site map base picker (outline, local tiles, Google road, Google satellite) over the existing site pins and clusters; click-to-pin with reverse address and Street View; the route planner stops get a road route line, distance and time; the admin site edit gets place search that fills the site latitude and longitude (and the address when empty), saved only through the existing guarded site edit.
- **Not done / notes**: usage counts are per process and reset on restart (a persisted counter would need a new database function: listed for the owner, not added). No Maps JavaScript SDK (it would need a key in the browser and a security-policy change).

## Tests
`apps/api/test/maps-google.test.ts`, `apps/web/src/components/googleMaps.test.tsx`, `siteMapGoogle.test.tsx`.

## Touchpoints (sweep)
Changed: dashboard and sites site map (SiteMap base picker, click-to-pin), route planner, admin site edit, site identity change request (place search, Street View link), new site form (place search), Settings > Map, installer env line, contract, i18n EN/AR, docs.
Checked, no change needed: phone/PWA field pages (use the same web screens and the `geo:` navigate link, which opens the phone's own map app), coordinate check (Settings, compares stored points, no map provider), media photo geo tags (EXIF compare, no map), data-quality and daily plan (coordinates only), printed site sheet (text coordinates, no live map), exports (carry latitude/longitude columns, no map call), acquisition site location (proposes coordinates from candidate data; no search). There is no separate Connect or native app in this repository: Connect and mobile use the web app and this API.

## Follow-up: persistent usage counters (8901, 2026-12-07)

The monthly usage counters of the caps live in the server process by default: a restart resets them. The `google` settings object gains `persist_usage` (boolean, off by default). While on, the API counts through the definer-only table `maps_google_usage` (one row per month and feature; RLS on, the only policy is for `pmis_definer`, `pmis_app` has no direct grant) and its two doors: `maps_usage_add(month, feature, n)` (one atomic upsert, answers the new count) and `maps_usage_month(month)` (the read). `GET /maps/google/usage` then answers `since: "month_start"` and `persist: true`. While off everything is exactly as 8900. No new route, no new permission key.
