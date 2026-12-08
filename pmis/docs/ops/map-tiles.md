# Map tiles (ops note)

- Contract 0.15.341, migration 0412. The setting is `ui.features`, section `map`. Default: off, empty address.
- The tile address must be a path on this server containing `{z}`, `{x}` and `{y}`; no host, no `//`, no `..`. The API rejects anything else (422), so the page security policy (`img-src 'self' data: blob:`) needs no change.
- The installer serves `/tiles/` from `TILES_DIR` only when that variable is set; the location repeats the four security headers and the CSP line like the other locations (`tools/install/test-nginx-headers.sh` checks them).
- No new dependency, no outside account, no outside request.

## Building the tiles on this server (`tools/install/install-map-tiles.sh`)

- One command, once: `sudo bash tools/install/install-map-tiles.sh` (`--list` shows the tile counts, `--dry-run` checks the server and changes nothing). `tools/install/test-map-tiles.sh` checks the counts and the dry run without root or network.
- Data: the free country extract of OpenStreetMap from Geofabrik (ODbL licence, about 77 MB, one download, checked with its md5). The only outside request is that download, made by the installer, never by the app or the browser.
- Result: road, road-name, town and coast tiles for zoom 5 to 11 (11,084 tiles, about 100 MB) in `TILES_DIR` (default `/srv/tiles`). The temporary database and the download are removed afterwards. Names show in Arabic when the data has one.
- Then set `TILES_DIR` for `install-ubuntu.sh`, and in Settings > Screens > Map: address `/tiles/{z}/{x}/{y}.png`, zoom 5 to 11, credit line "(c) OpenStreetMap contributors". Without tiles the outline map stays.
- Needs 1.5 GB memory and about 1.5 GB of temporary disk while it runs (one to two hours for the render, once).

## Google Maps provider (ops note, migration 8900, contract 0.15.8900)

- A second provider beside the local tiles; the local tiles and the outline map are unchanged and both can be on. Setting: `ui.features`, section `map`, key `google` (switch off by default, features, tier, monthly caps, alert percent, hard stop, country bias). No table, no grant, no permission key.
- The key is `GOOGLE_MAPS_API_KEY` in `/etc/.../pmis.env` (the installer keeps the line on every update). Never in the repo, the database, a log or a browser. After adding it: `sudo systemctl restart sham-api`. In Google Cloud restrict the key to this server's address and to: Geocoding API, Places API (New), Routes API, Map Tiles API.
- All calls go from the API to fixed hosts (`maps.googleapis.com`, `places.googleapis.com`, `routes.googleapis.com`, `tile.googleapis.com`), no redirect, 8 s timeout, minimal field masks. The page security policy is unchanged: tiles reach the browser as pictures from this server (`/api/v1/maps/google/tiles/...`). The server needs outbound HTTPS to these four hosts only.
- Usage per month and feature is counted in the database (migration 9374; a restart does not reset it, all API processes share it) and shown in Settings > Screens > Map. Caps with the hard stop answer 429. Set the same quotas in Google Cloud: that is the real ceiling.
- Street View is a plain link (no key, no cost). Tiles are not stored on the server (the terms of the tiles).
