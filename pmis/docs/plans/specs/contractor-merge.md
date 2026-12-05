# Contractor merge: merge a duplicate contractor into the one that stays (Telecom Site Delivery Workspace)

Builds on extra-6 (site merge, 0823, spec `docs/plans/specs/extra-6-merge-sites.md`) and the DI-5 merge gate (1850, spec `docs/plans/specs/di5-merge-gate.md`). Migration 1851, contract 0.15.1851.

- `GET /settings/contractor-merge/preview`, `POST /settings/contractor-merge` (reason, audited) and `GET /settings/contractor-merge/log`, under the same door as the site merge: `merge_allowed()` (the System Admin always, or a holder of `templates` edit for all regions while `imports.merge.templates_owner` is on).
- The columns that reference `external_parties` are found from the catalog (`contractor_merge_refs`) and repointed in one transaction; the entity aliases of the duplicate follow; the duplicate is hidden with `merged_into_party_id`, never deleted. A unique clash refuses the whole merge.
- The match engine no longer offers a hidden contractor.
- Web: `settings/ContractorMerge.tsx`, reachable from Settings.

Not covered on purpose: names typed as free text in register rows are not rewritten; people (accounts) are never merged; companies merge with the K items.
