# L4: operational dashboard cards for invoices, warehouse, risks and issues

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Carrier check (2026-12-04, against main and open PR heads): built and merged, #510 (dashboard cards for invoices, pending warehouse movements and stale open risks).

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; links and relations to existing registers stated; connections checked (registers, Settings, hub D55, gear and quick access, rights, templates) and listed in the PR body; one push per PR; contract history bullet after the 0.15.204 line, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md. Where #430 (register_links) is on main, links are register_links rows, not code.

## Agreed details
Priority map, each card managed from Settings > Dashboard like the existing ops cards (0300-0303): (1) invoice ages and due dates (dates exist since 0185); (2) pending warehouse movements; (3) stale open risks and issues (with the record_idle alert). Today only permits_hse, utility+hlc, contractors and quality have ops cards.

## Reserved numbers (re-verify live before building)
migration 0590, label 0.15.450

## Done (verified 2026-12-09)

- Card: invoice ages and due dates: db/sql/702_dash_ops_finance_stock_risk.sql
- Card: pending warehouse movements: 702 sql
- Card: stale open risks and issues with the record_idle alert: 702 sql; db/sql/671_sla_breach_alert.sql
