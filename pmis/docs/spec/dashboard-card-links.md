# Dashboard card links keep the dashboard filters (DB item 8, part 1)

Goal: the number on a card equals the list it opens.

- One helper (`pages/dashboardLinks.tsx`): the dashboard puts region, cluster and project phase in a context; `RegLink` adds them to the address of a register, `sitesLink` opens the Sites list with them (a phase goes through the filter tree `adv`, as the dashboard does).
- Applied to the "open register" links of: Permits/HSE, GECOL and HLC, Quality, Changes and Meetings, Invoices, Risks, Issues, Procurement. Not applied: Approvals (own page, caller's items), Warehouse (own page, no region filter yet), Contractors ranking (company list).
- Registers: `GET /registers/{key}/records` takes `cluster_code` and `project_phase` (the record's site), additive, only narrows, visibility unchanged (contract 0.15.1053, no migration). The register page shows them as removable chips, saved views keep them.
- New links: Finance card (advances and invoices registers; the card is still drawn only for the configured readers), Phase card (each phase opens its sites), S-curve card (open the sites).
- Not passed: scenario, stream, view and the tree filter (sites fields, not register fields). Permissions untouched.

## Part 2 and 3 (2026-12-02): Warehouse, Approvals and the contractor ranking

- Warehouse card link (`warehouseLink`): opens the movements tab with the dashboard region as the filter tree (`?tab=movements&adv=<tree>`; the movements filter already knows `region_id`). The page reads `tab` and `adv` from the URL.
- Approvals card link (`approvalsLink`): carries the region as `?region_id=`; the inbox keeps the waiting tasks of that region (the task's `region_id`) and shows the region as a removable chip.
- Contractors ranking card link (`companiesRankingLink`): opens `/companies?tab=ranking&region_id=`. `GET /reports/contractor-performance` takes the optional `region_id` (contract 0.15.2002, no migration): the site-based counts (issues, snags, quality, orders) keep only the sites of that region, mirroring the `phase` of 0.15.368; it only narrows, row security unchanged. The ranking shows the region as a removable chip.
