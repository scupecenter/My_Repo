# DB-8 handover: dashboard card links keep the dashboard filters

Date: 2026-12-02. Status: draft, part 2 is work in progress.

## What this branch adds

- Part 1 (contract 0.15.1053): `GET /registers/{key}/records` takes optional `cluster_code` and `project_phase`; they only narrow the list, the caller's visibility is unchanged.
- Part 2 (WIP): the Warehouse card link keeps the dashboard filters.
- Part 3 (contract 0.15.2002): `GET /reports/contractor-performance` takes optional `region_id` (1 to 7); the site-based counts (issues, snags, quality, orders) keep only the sites of that region, like `phase` of 0.15.368. It only narrows; the caller's row security still decides the rows, and without the parameter nothing changes.

Additive and read only. No migration, no grant, role or permission change.

## Still to do

- Finish part 2 and re-check the Warehouse movements, Approvals inbox and contractor ranking links.
- Run the API and web test suites in CI; no local PostgreSQL is available for the API DB tests.
