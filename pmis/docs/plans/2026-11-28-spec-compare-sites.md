# Spec: compare two sites (0.15.1494, migration 1494)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Status (checked against main 2026-12-04): built, code found: routes `/sites` and `/reports/site-compare` in the code.

Goal: put two sites side by side: status, task counts, delays and the days in each stage.

Choices:
- Read only, no table. Stacked on time in stage (0623): the stage days are those of that function, so the two views never disagree.
- Lives as a tab on the Site page (the page's site is the first), not a new route, so no navigation or permission entry is added. The route is `/reports/site-compare`, not under `/sites`, so it cannot be shadowed by the site id route.
- Rights: view on sites, the caller's regions; a site outside them answers 404 for the pair; the same site twice is 422.
- The difference is second minus first.

## Done (verified 2026-12-09)

- Read only, no table; stage days from the time-in-stage function: db/sql/1494_site_compare.sql
- Tab on the Site page, route /reports/site-compare: api insights/stage-times.controller.ts; web
- Rights: view on sites, caller regions, outside site 404, same site twice 422: api/test/site-compare.test.ts
- Difference is second minus first: 1494 sql
- Migration 1494 and contract 0.15.1494: migration 1494
