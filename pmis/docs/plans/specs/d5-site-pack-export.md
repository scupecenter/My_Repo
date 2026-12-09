# D5: site-pack export obeying field permissions

Status (checked against main 2026-12-09): 3 of 4 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. PDF variant of the site pack ("Zip or PDF"). Missing: only the zip site pack was found; no PDF site pack path located


Status: spec only, no code.

Carrier check (2026-12-04, against main and open PR heads): built and merged, #521 (site pack of one site as a zip, D5). A rebuild is open in #2652.

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; links and relations to existing registers stated; connections checked (registers, Settings, hub D55, gear and quick access, rights, templates) and listed in the PR body; one push per PR; contract history bullet after the 0.15.204 line, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md. Where #430 (register_links) is on main, links are register_links rows, not code.

## Agreed details
Zip or PDF site pack per site. Fields the user may not read are left out. Goes through the existing export lock and audit.

## Reserved numbers (re-verify live before building)
ORM 0601, label 0.15.461


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Zip site pack of one site (D5), reserved migration 0601 stays unused | openapi 0.15.461 entry; site_pack parts in master export; apps/api/test/site-pack.test.ts |
| 2 | Fields the user may not read are left out | apps/api/src/exports/master-export.service.ts (parts per rights); site-pack.test.ts |
| 3 | Goes through the existing export lock and audit | master-export.service.ts audits master_export.start and download (log_audit_write) |
