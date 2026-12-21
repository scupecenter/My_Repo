# L9: register rules keys in Settings

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; links and relations to existing registers stated; connections checked (registers, Settings, hub D55, gear and quick access, rights, templates) and listed in the PR body; one push per PR; contract history bullet after the 0.15.204 line, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md. Where #430 (register_links) is on main, links are register_links rows, not code.

## Agreed details
Show the rules keys of every register in the register columns screen (section Register rules) instead of editing JSON by SQL; the invoice currency rules.currency = LYD is the first. Complete screen-to-setting coverage list belongs to the gear proposal G4.

## Reserved numbers (re-verify live before building)
migration 0643, label 0.15.572 (re-assigned after a live scan of main and all open PRs).

## Done (verified 2026-12-09)

- Register rules keys shown in the register columns screen (section Register rules): db/sql/642_register_rules_screen.sql; web api/registerRules.ts
- Invoice currency rule as the first key: db/sql/429_invoice_rules.sql
