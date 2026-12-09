# L5: date_approaching alerts

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Reserved number prisma 0591 is no longer free (taken by 0591_doc_live_spec_dedupe)
- label 0.15.451 still free. Any further L5 build must re-pick the migration number, exactly as the spec's "re-verify live" note says


Status (checked against main 2026-12-09): 1 of 2 points executed, 1 open.

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; links and relations to existing registers stated; connections checked (registers, Settings, hub D55, gear and quick access, rights, templates) and listed in the PR body; one push per PR; contract history bullet after the 0.15.204 line, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md. Where #430 (register_links) is on main, links are register_links rows, not code.

## Agreed details
Third alert type date_approaching {register_key, date_field, days_before} on the 0342 structure (EN/AR template, closed audience, dedupe). Fields: invoices due_date, permits valid_to, contractors safety_cert_expiry and contract_end; C4 calibration due joins when C4 exists. Today only record_idle and weekly_status_missing exist.

## Reserved numbers (re-verify live before building)
prisma 0591, label 0.15.451

## Done (verified 2026-12-09)

date_approaching kind in alert-rules.service.ts (built)
