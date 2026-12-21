# Spec: A1 site latitude, longitude and address from the selected acquisition candidate
Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.
## Requirements
- When a candidate is selected in Acquisition, offer to fill the site latitude, longitude and address from it.
- Fill empty fields automatically as an offer; when a field already has a value, ask for confirmation before overwriting. Never overwrite silently.
- Rights follow the matrix; no widening. Audit the change as any site edit.

## Standing rules that apply (from the owner via Main)
Additive migrations only; hide, never delete; no permission widening; no security changes; nothing public; no dependency changes. Accumulating SQL functions are patched in place and idempotently. A new table needs a data_reset_plan() in-place patch and pmis_reset_owner grants. Any new public share link calls SecurityLocksService.assertSharingAllowed(); exports honour the disable_export lock. Docs, READMEs and the openapi history entry go in the same PR as the code. Each PR lists the places covered and excluded, the connections checked (registers, Settings, D55 hub, quick-access gear, links, rights, templates) and the auto-fill opportunities. Placement checklist: Settings, responsibility matrix, lookups, filter panel, dashboards, notifications, exports, search.

## Numbering
Reserved by Main (21:38): migrations 0610-0639 (db/sql one lower, 0609-0638) and labels 0.15.470-0.15.499 for all of agent 3's PRs. Re-verify against live main and open PRs before pushing; the first PR to merge keeps a number.

## Done (verified 2026-12-09)

- migration 0611_site_address_change (identity.address)
- components/AcquisitionSiteLocation.tsx (offers candidate coordinates via Change Control proposal, asks before overwrite, never writes directly)
- acquisitionLocation.test.tsx covers offer, confirm, and hide-when-matching
