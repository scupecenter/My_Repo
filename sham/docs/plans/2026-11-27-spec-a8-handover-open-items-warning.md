# Spec: A8 readiness_handover / O&M acceptance warning

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## Requirements
- On submit of the readiness handover (O&M acceptance), show the open snag, issue and quality counts of the site and ask for confirmation.
- Warn, do not block: the user may confirm and continue.
- Counts come from the existing registers; no new data entry.

## Standing rules that apply (from the owner via Main)
Additive migrations only; hide, never delete; no permission widening; no security changes; nothing public; no dependency changes. Accumulating SQL functions are patched in place and idempotently. A new table needs a data_reset_plan() in-place patch and pmis_reset_owner grants. Any new public share link calls SecurityLocksService.assertSharingAllowed(); exports honour the disable_export lock. Docs, READMEs and the openapi history entry go in the same PR as the code. Each PR lists the places covered and excluded, the connections checked (registers, Settings, D55 hub, quick-access gear, links, rights, templates) and the auto-fill opportunities. Placement checklist: Settings, responsibility matrix, lookups, filter panel, dashboards, notifications, exports, search.

## Numbering
Reserved by Main (21:38): migrations 0610-0639 (db/sql one lower, 0609-0638) and labels 0.15.470-0.15.499 for all of agent 3's PRs. Re-verify against live main and open PRs before pushing; the first PR to merge keeps a number.

## Done (verified 2026-12-09)

- Warn on submit with the open snag, issue and quality counts: apps/web/src/components/RegisterDrawer.tsx.
- Warn, never block; the user confirms and continues: covered by apps/web/src/pages/handoverWarn.test.tsx.
- Counts come from the existing registers, no new data entry: the site page counts (open snags, open issues) feed the warning.
