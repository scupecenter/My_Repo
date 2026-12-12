# Dashboard CPI card

A dashboard card `ops_cpi` (catalogue patch, migration 1052, contract 0.15.1055) shows the cost performance index of the sites that have a budget line: earned value divided by actual cost, summed over the site lines of `GET /finance-hub/budget` (the budget service of the budget PRs #668/#671; no second calculation, no new budget field).
- Same reader rule as that report (the caller's rights on the Invoices register). Without budget lines or without the right the card renders nothing (hidden); the shared no-access line comes with the layout-controls PR.
- The value is drawn by `IndexReading` (kind cpi): label (Under budget, On budget, Over budget), one-line explanation, wording and edges from Settings (#1049). Totals planned, actual, paid. The five site lines with the lowest CPI, each opening the Finance hub.
- Shown, hidden and ordered per tab in Settings > Dashboard like every card. No permission, route or schema change; one catalogue code.
- Rollout: applies to the Dashboard cards list. Not applied: contractor lines (no earned value for parties yet), per-region split (follow-up with the budget stack).
