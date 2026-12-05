# Budget: earned value from the Project Status weight tree

The progress used for earned value of a site budget line (`GET /finance-hub/budget`) was the approved share of its milestone-counting tasks. It is now the weighted progress of the site in the Project Status weight tree: the same engine (`dash_project_status`, grouped by site) and the same weight set in force as the dashboard Project Status card. EV = planned x progress; CPI, EAC, VAC and the dashboard CPI card follow. Contract 0.15.1840, no migration, no new setting, no permission change.
- The engine runs once for all budget sites (the site set is the budget lines), not once per site.
- A site with no measured items has no progress (dashes). A caller without dashboard rights gets no progress (engine follows the caller's rights).
- Party lines have no progress (unchanged).
- Rollout: Finance hub table, dashboard CPI card. Not applied: party lines. Remaining in the stack: contract value + PO, equipment cost, hourly rates, editable lists.
