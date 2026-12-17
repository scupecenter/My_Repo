# L-A2: entity links, show all related records

Status: built (draft PR #1219). Contract 0.15.1219. No migration, no table, no grant or permission change.

## Scope

The Related records panel (site, company, task, snag, document, warehouse item) lists five records per group and a count; the rest was not reachable.

- `GET /entities/{kind}/{id}/related` gains the optional query parameters `group` and `register_key`: with them, one group is returned in full (cap 200). Without them the response is unchanged.
- A "Show all" button appears only on a group with more records than listed and reads through the same endpoint with the two parameters.
- Extension: the kind `meeting` (meetings table: a site lists its meetings, a meeting names its site). Wiki: no wiki module exists in the app, so not applicable; adding one later is one more kind in the service.
- L-A1 (the panel on site, company, task, snag, document, warehouse item) is already on main (0.15.904).

## Access

Same access and region filtering as before; the filter is applied after the same reads. A group the caller cannot read is left out whole, with its count.

## Rollout

Every host of the panel uses the one component (`EntityRelated`, `EntityRelatedButton`: Site, CompanyRecords, TaskDrawer, SiteSnags, SiteDocuments, Warehouse), so all get the button. No partial rollout. The register drawer's own Related records panel (`RelatedRecords`, different endpoint) is not changed.

## Excluded

A wiki kind (no module); a Related button on a meeting screen (meetings open as a register; the register drawer already has its own panel). Paging beyond 200.

## Tests

- web `EntityRelated.test.tsx` (4), api `entity-related-rules.test.ts` (9).
- The meeting SQL is covered by the rules tests; first database run is CI.

## Ops

`docs/ops/entity-links-show-all.md`. Arabic changelog fragment `2026-11-30-entity-links-show-all.md`.
