# PMO ownership, programme optionality, and contract merge order

Recorded 2026-12-15 from the Structurizr/C4 review (items C4-20261215-05 and
C4-20261215-09). Documentation only.

## PMO carriers and ownership

PMO is one governance layer over PMIS, delivered by six open carriers that
merge through the normal exact-head CI and audit gates; no carrier is a
second product and none may be merged partially:

| Carrier | Owns |
|---|---|
| #3866 | PMO export (site PDF package, bulk export) |
| #3869 | Cross-project risk response, aggregation, exposure trend |
| #3875 | Integration wiring (connector registry, wiring verification) |
| #3912 | On-prem sales readiness (installer, license, setup, backup) |
| #3915 | PMO features bundle (dependencies, change control, Monte Carlo, capacity, stakeholders, roadmap, benefits, executive portal) |
| #3916 | PMO path and automation (demand to exactly one project, gate delivery, automation registry) |

The `pmo*` folders under `pmis/apps/api/src` belong to this one layer; a new
PMO folder is declared in the architecture inventory in the same change that
adds it. Layer direction is PMO -> engines -> database, enforced by the
architecture gate in `pmis/tools/quality/architecture/`.

## Programme is optional grouping, never a mandatory layer

A portfolio contains projects directly. The programme object in migration
9690 (`pmo_programmes`, carrier #3915) is an optional grouping inside one
portfolio: its settings switch `programmes.enabled` defaults to `false`, a
project needs no programme to exist or to be governed, and no workflow,
gate, or report may require a programme between the portfolio and the
project. Turning the switch on only adds grouping and rollup.

## Contract merge order and schema regeneration

Each PMO carrier carries unique OpenAPI paths, so the contract is never
taken wholesale from the most recently updated carrier (that loses paths).
At merge time the contract is union-merged path by path, then
`pmis/apps/web/src/api/schema.d.ts` is regenerated from the merged contract
(`npm run gen:api` in `pmis/apps/web`) in the same carrier, and the
architecture gate proves OpenAPI paths and schema paths are identical
before the merge completes. The same regeneration rule applies inside every
carrier that touches `pmis/contracts/openapi.yaml`.
