# CP-04: route order on Daily Plan

The Daily Plan More menu gets "Route order (nearest next)". It takes the distinct sites of the shown rows that have map coordinates (the Site Map data, same rights), orders them nearest-next from the first site (`nearestOrder`, the rule of the site map route planner N-081) and shows the existing Route planner panel: stops, move up/down, distance, map link (Map setting `route_link_url`), copy, clear. Nothing is stored, no outside service is called. If no site has coordinates a message says so. No API, migration, permission or setting change.
Tests: `pages/dailyPlan.test.tsx` (CP-04).
