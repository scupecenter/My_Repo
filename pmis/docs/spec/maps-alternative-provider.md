# Alternative maps provider (contract 0.15.9994, migration 9994)

- **Setting**: Settings > Screens > Map, alternative provider section. One
  generic provider next to the self-hosted tiles/OSM and the Google settings
  option (9635). The admin enters a provider name, an https geocoding/places
  base URL (Nominatim-compatible `/search`, `/reverse`, `/lookup`), an https
  route base URL (OSRM-compatible `/route/v1/driving/...`), an https tile
  template with `{z}/{x}/{y}`, a monthly cap with a hard stop, and an optional
  API key. Off by default; enabling needs at least one service address.
- **Key**: write-only. Stored only as the AES-256-GCM envelope in
  `map_alternative_provider.secret_enc`, written through
  `admin_set_map_alternative_provider` (System Admin, step-up, reason, If-Match)
  and read back only as `key_configured`. It never appears in a screen, response,
  log, error or export. Clear-key removes it; delete resets the whole provider.
- **Doors**: `GET /maps/alternative/status|geocode|reverse|places/autocomplete|places/:id|route|tiles/:z/:x/:y`
  for map users (sites or dashboard view, or the map settings admin), and
  `GET|PUT /settings/map-alternative-provider` plus
  `POST /settings/map-alternative-provider/test` for the admin. The test makes
  one real call to every configured service (geocoding, routes, tiles) with the
  entered or stored values (the stored sealed key is sent only to the stored
  addresses; a different entered address is tested with the entered key or no
  key, so the test can never steer the sealed key to another host) and returns
  `ok`, `detail` and a per-service
  `services` list; a service with no address is not tested.
- **Consumption**: while the provider is enabled, the screens actually use it:
  SiteMap draws its tiles as the first base (named by the editable provider
  name) and click-to-pin reverse-geocodes through it, PlaceSearch suggests and
  searches through it, and the RoutePlanner road route comes from it with the
  OSRM overview geometry drawn as the road line. A service the provider does
  not offer keeps its previous source; a failing chosen provider shows an
  error, never a silent fall-back.
- **Fail closed**: disabled, no address, a refused address (non-https, private
  or loopback host, credentials), a wrong or removed key, or a silent provider
  answers an error with no secret in it and no silent fall-back to Google or
  OSM. The browser never contacts the provider, so the page security policy is
  unchanged. Every provider call is pinned: the entered host is resolved on the
  server, every resolved address must be globally routable, and the connection
  is pinned to a validated address (TLS name and certificate still checked
  against the entered host), so DNS rebinding cannot steer a call — or the key
  it carries — to a private target; redirects are never followed and answer
  bodies are size-capped.
- **Cap**: every external call is counted in `maps_alternative_usage` inside
  `maps_alternative_usage_add`, which reads the cap and hard stop from the
  stored configuration itself under a row lock; at the cap with the hard stop
  on, the call is refused (429) before any external request and is not counted.
- **Google**: paid Google features stay a settings option, off by default; no
  other paid tool is added.
