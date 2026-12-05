# CP-04: route order on Daily Plan

The Daily Plan More menu gets "Route order (nearest next)". It takes the distinct sites of the shown rows that have map coordinates (the Site Map data, same rights), orders them nearest-next from the first site (`nearestOrder`, the rule of the site map route planner N-081) and shows the existing Route planner panel: stops, move up/down, distance, map link (Map setting `route_link_url`), copy, clear. Nothing is stored, no outside service is called. If no site has coordinates a message says so. No API, migration, permission or setting change.
Tests: `pages/dailyPlan.test.tsx` (CP-04).

## Route order of the plan rows (registers-lane review)
The More menu also has "Order the rows by route" / "Order the rows by site code". On, the plan rows are listed by visit order: the distinct sites go through `nearestOrder` from the first site (site-code order) and every row follows its site; sites without coordinates stay last in site-code order. Off (the default) is the site-code order of the server. The choice is a view preference of this browser (`dailyPlan.byRoute`, lib/localPref.ts); the server ORDER BY, exports and email copy are unchanged. No API, migration, permission or setting change.
