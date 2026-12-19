# Spec: Google Maps as a second map provider (MAPS-GOOGLE-PROVIDER)

Status: built (migration 8900, contract 0.15.8900). Owner decision: Google Maps in addition to the local OpenStreetMap map, both live side by side, nothing deleted.

## Design
- **Setting**: `ui.features` section `map`, key `google` (Settings > Screens > Map > Google Maps). Same guarded save as the rest of the section: reason, If-Match, one audit row. The validator and seed are patched in place by the migration (no rebuild). Keys: `enabled` (off), `default_provider` (osm|google), seven feature switches, `tier` (free|paid), four monthly caps (0 = none), `alert_percent`, `hard_stop`, `region`.
- **Key**: the sealed write-only key of migration 9635, entered in Settings > Screens > Map and stored encrypted in the database; never in a response, a log or the server environment. The settings screen shows only "set" or "not set", with clear to remove it.
- **Server proxy**: `apps/api/src/maps`. The browser never contacts Google, so the page security policy (`img-src 'self'`) is unchanged. Routes: `GET /maps/google/status|usage|geocode|reverse|places/autocomplete|places/:id|route|tiles/:layer/:z/:x/:y`. Fixed hosts, no redirect, timeout, answers trimmed to the fields used, minimal field masks.
- **APIs**: Geocoding (address and reverse), Places API (New) autocomplete and details with a session token per search, Routes API (no live traffic) for road routing, Map Tiles API 2D (roadmap, satellite) with a cached session. Street View is a link (no key).
- **Limits**: per-feature monthly caps counted in the database (`maps_google_usage`, migration 9446, shared by every API process and kept across restarts); hard stop = 429 and a refused call is not counted; alert flag at the percent; shown to admins at `GET /maps/google/usage`. Google Cloud quotas are the real ceiling (documented).
- **Activation test**: `POST /settings/map-google-key/test` makes one real call to each configured service (Geocoding, Places, Routes, Map Tiles by their feature switches and provider choices), each counted against its own monthly counter; a failed service is named and never falls back to another service or provider. When no service is configured yet, Geocoding alone proves the key.
- **Linked to the existing data**: the site map base picker (outline, local tiles, Google road, Google satellite) over the existing site pins and clusters; click-to-pin with reverse address and Street View; the route planner stops get a road route line, distance and time; the admin site edit gets place search that fills the site latitude and longitude (and the address when empty), saved only through the existing guarded site edit.
- **Not done / notes**: no Maps JavaScript SDK (it would need a key in the browser and a security-policy change). Operational acceptance with a real Google key is separate from this code.

## Tests
`apps/api/test/maps-google.test.ts`, `apps/web/src/components/googleMaps.test.tsx`, `siteMapGoogle.test.tsx`.

## Touchpoints (sweep)
Changed: dashboard and sites site map (SiteMap base picker, click-to-pin), route planner, admin site edit, site identity change request (place search, Street View link), new site form (place search), Settings > Map, installer env line, contract, i18n EN/AR, docs.
Checked, no change needed: phone/PWA field pages (use the same web screens and the `geo:` navigate link, which opens the phone's own map app), coordinate check (Settings, compares stored points, no map provider), media photo geo tags (EXIF compare, no map), data-quality and daily plan (coordinates only), printed site sheet (text coordinates, no live map), exports (carry latitude/longitude columns, no map call), acquisition site location (proposes coordinates from candidate data; no search). There is no separate Connect or native app in this repository: Connect and mobile use the web app and this API.

Per-person limit: geocoding, places and routes share 30 calls per person per minute and 5000 per day for the whole system; tiles allow 600 per person per minute and 100000 per day. The limiter is the shared database limiter, so it survives a restart and is shared by all API processes. Over the limit the answer is 429 with Retry-After. The monthly feature counts and caps are kept in `maps_google_usage` (migration 9446).
