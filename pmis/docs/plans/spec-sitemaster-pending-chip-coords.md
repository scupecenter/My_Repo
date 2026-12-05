# Spec: Site Master wide table, pending-changes chip and coordinates editor

Status: BUILT in this PR (draft). Site Master wide table (`apps/web/src/components/SitesWideTable.tsx`).

## Agreed requirements
- Pending chip with the new value and the state on every wide cell whose site identity field (name, Arabic name, coordinates, region, cluster) has an open Change Control draft; a returned draft shows its L2 note once (tooltip). Read from the existing change_control register list, one fetch for the whole table, no new endpoint.
- Coordinates editor on the Coordinates cell: latitude and longitude together, validated as a pair against the country bounds (the same rule as the site map's `has_coordinates`); the save is a Change Control proposal through the existing change-proposals endpoint with a reason of 3 characters or more, never a direct write. An open draft on the cell shows the chip instead of the editor. No map preview (skipped per the status section).
- Additions only: no existing cell, column or edit path changed; `WideTable` now prefers an explicit cell node over the empty-cell placeholder.

## Decisions
- Key column (approved 2026-12-05, project lead via the registers agent): a pending change links to its site by `register_records.site_id` - the register framework's own site column. change_control is a site_scoped register (0025), the site-identity proposal path writes the target site into `site_id` (0062/0071, `reg_save_record(..., p_site, ...)`), and existing rules join on it (0025, 0325). The register list returns every version, so the chip groups by `site_id` and keeps only open states (`entry`, `in_review`, `in_approval`); it must not filter on `is_current` - a draft is never the approved version in force.

## Standing rules that apply
- Same permissions, locks, Change Control, approvals and audit on every write path: the editor only proposes, L2 approves.
- EN and AR labels for every new string.
- No new dependencies. No CHANGELOG.md edit and no openapi version-line edit; the changelog entry goes in the PR body.

## Source
Brief from the project lead relayed 2026-12-04 16:05 (Africa/Tripoli), items of `docs/plans/2026-11-25-columns-and-direct-edit.md` (pending-changes chip for Change Control cells, coordinates editor; lines 110-114).

## Tests
`apps/web/src/pages/siteWidePendingCoords.test.tsx`: the chips (waiting, returned with note, other site, decided record), the editor (prefill, bounds validation, proposal body).
