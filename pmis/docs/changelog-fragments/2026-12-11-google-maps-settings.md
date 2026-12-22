## 2026-12-11: Google Maps as a Settings option (added)

**Added:** Google Maps alongside the hosted tiles, off by default (migration 9635, contract 0.15.9635): tile-source choice (hosted or Google), Google layer (roads or satellite), geocoding provider (none or Google) for searching an address and returning its coordinates, an optional country bias, and a write-only Google Maps API key field (stored encrypted and never returned). Tiles and geocoding pass through the server, so the browser never contacts Google. Document: `docs/spec/google-maps-settings.md`.
