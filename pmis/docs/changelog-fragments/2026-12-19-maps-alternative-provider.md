# Alternative maps provider (9994)

One generic alternative maps provider (geocoding, places, routes, tiles) as a
settings option next to the self-hosted tiles/OSM and Google: the admin enters
https service addresses and an optional sealed key in Settings > Screens > Map,
tests the connection, and enables it. Calls go through the server only, fail
closed with no silent fall-back, and are counted against a monthly cap with a
hard stop. Off by default; Google paid features remain a settings option.
The screens consume it while enabled (SiteMap tiles and click-to-pin,
PlaceSearch, RoutePlanner with the overview geometry line), the provider name
is editable on the settings screen and shown on the map, and the connection
test checks every configured service, not geocoding only.
