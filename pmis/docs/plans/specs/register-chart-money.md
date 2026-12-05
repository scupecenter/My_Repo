# Register chart and pivot money format (review item 30.1)

Approved in the consolidated 30-item review (owner's written yes 2026-12-01 17:58, relayed by the coordinator). No migration, no contract change; stacked on the SUP-54 branch (the shared currency formatter fmtMoney lives there).

- The register chart (decision V4) and the pivot table sum a measure field. When that field is a money column (a number field with `currency`, 0956), the sums now show through the shared currency formatter `fmtMoney`, exactly like the list cells (RegisterFields).
- A count and a plain number column keep the previous plain number format. Nothing is converted; the fraction digits follow the currency, as everywhere.
- Same rule applied in every similar place, per the standing order: the chart's slice list, its tooltips through the same formatter, and every pivot figure (cells, totals, grand total, drill labels).

Rollout: display only, no data or permission change, nothing to switch on.
