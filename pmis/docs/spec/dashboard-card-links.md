# Dashboard card links keep the dashboard filters (DB item 8, part 1)

Goal: the number on a card equals the list it opens.

- One helper (`pages/dashboardLinks.tsx`): the dashboard puts region, cluster and project phase in a context; `RegLink` adds them to the address of a register, `sitesLink` opens the Sites list with them (a phase goes through the filter tree `adv`, as the dashboard does).
- Applied to the "open register" links of: Permits/HSE, GECOL and HLC, Quality, Changes and Meetings, Invoices, Risks, Issues, Procurement. Not applied: Approvals (own page, caller's items), Warehouse (own page, no region filter yet), Contractors ranking (company list).
- Registers: `GET /registers/{key}/records` takes `cluster_code` and `project_phase` (the record's site), additive, only narrows, visibility unchanged (contract 0.15.1053, no migration). The register page shows them as removable chips, saved views keep them.
- New links: Finance card (advances and invoices registers; the card is still drawn only for the configured readers), Phase card (each phase opens its sites), S-curve card (open the sites).
- Not passed: scenario, stream, view and the tree filter (sites fields, not register fields). Permissions untouched.
