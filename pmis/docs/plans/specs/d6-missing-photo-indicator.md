# D6: missing photo evidence indicator

Status: the rule is built on main (checked 2026-12-04): the D6 `photo_rules.min_count` check in `apps/api/src/data-quality/data-quality.service.ts`. Whether the task and D3 report indicator is complete was not checked; read the code. Original status: spec only, no code.

Carrier check (2026-12-04, against main and open PR heads): merged in #522 (D6: missing photo indicator on document slots per photo_rules).

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; links and relations to existing registers stated; connections checked (registers, Settings, hub D55, gear and quick access, rights, templates) and listed in the PR body; one push per PR; contract history bullet after the 0.15.204 line, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md. Where #430 (register_links) is on main, links are register_links rows, not code.

## Agreed details
Surface missing photos per photo_rules on the task and in the D3 report. Read-only indicator, no blocking.

## Reserved numbers (re-verify live before building)
prisma 0602, label 0.15.462
