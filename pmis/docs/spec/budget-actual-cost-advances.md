# Budget: actual cost = invoices + (disbursed - returned advances)

`GET /finance-hub/budget` (budget PRs #668/#671) read the actual cost from the Invoices register only. The actual of a site line now is the invoices (current, not Cancelled) plus the net advances of the site: disbursed minus returned of its approved advance records (`financial_advances`, record type advance; returned = the settlement records of that advance). Contract 0.15.1056, additive, no migration, no new setting.
- New fields: `invoiced`, `advances` on each line; `advances_included` on the report. `paid` counts the net advances too (cash already out). Everything that reads the actual (used %, variance, CPI, EAC, the dashboard CPI card) follows.
- Reader rule: advances count only for a caller who also reads the Advances register in some region (`advances_included` false otherwise, the actual stays invoices only). Rows follow the caller's regions on both registers. Permissions untouched.
- Party lines carry no advances (an advance has no supplier). Advances of a site with no budget line are not shown anywhere new.
- Finance hub table: the actual cell hint shows the split invoices + advances.
- Rollout: site lines of the Finance hub table, the dashboard CPI card (via the same report). Not applied: party lines. Remaining in the budget stack: EV from the Project Status weight tree, contract value + PO, equipment cost, hourly rates, editable categories/currencies/roles.
