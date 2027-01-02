# Spec: A10 warehouse shortage (052) suggests draft procurement lines

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

## Requirements
- A shortage found in the warehouse view (052) suggests draft procurement lines. Suggestion only: nothing is created without a user action, and a created line is a draft.
- Rights follow the matrix; reorder limits from #443 (warehouse_reorder_limits) may feed the suggested quantity once merged.

## Standing rules that apply (from the owner via Main)
Additive migrations only; hide, never delete; no permission widening; no security changes; nothing public; no dependency changes. Accumulating SQL functions are patched in place and idempotently. A new table needs a data_reset_plan() in-place patch and pmis_reset_owner grants. Any new public share link calls SecurityLocksService.assertSharingAllowed(); exports honour the disable_export lock. Docs, READMEs and the openapi history entry go in the same PR as the code. Each PR lists the places covered and excluded, the connections checked (registers, Settings, D55 hub, quick-access gear, links, rights, templates) and the auto-fill opportunities. Placement checklist: Settings, responsibility matrix, lookups, filter panel, dashboards, notifications, exports, search.

## Numbering
Reserved by Main (21:38): migrations 0610-0639 (db/sql one lower, 0609-0638) and labels 0.15.470-0.15.499 for all of agent 3's PRs. Re-verify against live main and open PRs before pushing; the first PR to merge keeps a number.

## Done (verified 2026-12-09)

- pages/shortageDraft.test.tsx
- docs/customer/shortage-draft-purchase-request.md (suggestion only, created lines are drafts
- the reorder-limit feed is a declared exclusion until the reorder-limits change lands)
