# Spec: consolidated site acceptance pack (field mode phase 4)
Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Carrier check (2026-12-04, against main and open PR heads): built and merged, #557 (consolidated site acceptance pack).
## Agreed requirements
- One consolidated site acceptance pack for the client, built from the existing PAC, FAC and HOTO documents of a site.
- Built with the existing zip.service (no new dependency); output is one archive per site with an index.
- Honours the disable_export lock and sharing locks; no new public link (if a link is ever offered it calls SecurityLocksService.assertSharingAllowed()).
- Rights follow the responsibility matrix; no widening.
## Open details to settle while building (from the code, not from the owner)
- Which document states are included (approved only is the safe default); file naming; Arabic and English index.

## Standing rules that apply (from the owner via Main)
Additive migrations only; hide, never delete; no permission widening; no security changes; nothing public; no dependency changes. Accumulating SQL functions are patched in place and idempotently. A new table needs a data_reset_plan() in-place patch and sham_reset_owner grants. Any new public share link calls SecurityLocksService.assertSharingAllowed(); exports honour the disable_export lock. Docs, READMEs and the openapi history entry go in the same PR as the code. Each PR lists the places covered and excluded, the connections checked (registers, Settings, D55 hub, quick-access gear, links, rights, templates) and the auto-fill opportunities. Placement checklist: Settings, responsibility matrix, lookups, filter panel, dashboards, notifications, exports, search.

## Numbering
Reserved by Main (21:38): migrations 0610-0639 (db/sql one lower, 0609-0638) and labels 0.15.470-0.15.499 for all of agent 3's PRs. Re-verify against live main and open PRs before pushing; the first PR to merge keeps a number.

## Done (verified 2026-12-09)

#557 merged (acceptance pack zip with index and manifest, contract 0.15.472); acceptance-pack code and zip.service in apps/api/src; the file's own "Status: not built" line is stale, its carrier-check line is correct
