# Map marker option: dot (DB-D, DB-5)

The site map (dashboard OV-12 and the Site Register SC-10, one component `SiteMap`) keeps its status colours (SiteStatus list tokens), the pulse on in-progress sites, the red ring on late sites and the site panel on click. New: a personal switch "Map markers as dots" (Settings > Screens > Interface > On this device, default off = the tower) draws the light alone, a little larger, without the tower shape. Browser only; no API, migration or permission change.

Tiles: the self-hosted tile layer is already built (`TileMap`, Settings > Screens > Map: switch, same-origin `tile_url`). It stays off, with `tile_url` empty, until an address is set; the map stays on the outline renderer until then. Nothing is fetched from outside the server.
