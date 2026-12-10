# CPI in the Finance hub budget table comes with a label and an explanation

The CPI column of the budget table (`GET /finance-hub/budget`, from the budget PRs) no longer shows a bare number. Each value is drawn by `IndexReading` (kind `cpi`, compact): the value plus "Under budget", "On budget" or "Over budget", with the one-line explanation as a hover hint and once under the table. Edges and wording come from Settings > Dashboard > SPI and CPI wording (`dashboard.index_texts`). No value shows a dash.
- Web only: no migration, no endpoint, no permission change. Same reader rule as the table.
- Applies to the site and contractor lines of the Finance hub budget table. The dashboard CPI card is the next PR (card catalogue patch, same reader rule).
