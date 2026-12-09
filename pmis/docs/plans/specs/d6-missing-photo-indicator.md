# D6: missing photo evidence indicator

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Carrier check (2026-12-04, against main and open PR heads): merged in #522 (D6: missing photo indicator on document slots per photo_rules).

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; links and relations to existing registers stated; connections checked (registers, Settings, hub D55, gear and quick access, rights, templates) and listed in the PR body; one push per PR; contract history bullet after the 0.15.204 line, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md. Where #430 (register_links) is on main, links are register_links rows, not code.

## Agreed details
Surface missing photos per photo_rules on the task and in the D3 report. Read-only indicator, no blocking.

## Reserved numbers (re-verify live before building)
migration 0602, label 0.15.462

## Done (verified 2026-12-09)

- min_count data-quality rule in data-quality.service.ts (lines 117-121)
- PR #522 MERGED (GraphQL-verified)
