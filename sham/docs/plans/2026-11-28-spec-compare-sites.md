# Spec: compare two sites (0.15.1494, migration 1494)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Goal: put two sites side by side: status, task counts, delays and the days in each stage.

Choices:
- Read only, no table. Stacked on time in stage (0623): the stage days are those of that function, so the two views never disagree.
- Lives as a tab on the Site page (the page's site is the first), not a new route, so no navigation or permission entry is added. The route is `/reports/site-compare`, not under `/sites`, so it cannot be shadowed by the site id route.
- Rights: view on sites, the caller's regions; a site outside them answers 404 for the pair; the same site twice is 422.
- The difference is second minus first.
