# Contract Quantities (BOQ) register (G-1, migration 1130)

The contracted quantities of the project: one row per item of the contract for a package, a contractor and a site type. It is the baseline for what was supplied, issued and installed, so the remaining quantity can be computed instead of typed.

- Key and module: `contract_boq`. Two approval levels, several records per site. Template: `TPL-CONTRACT-BOQ`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`contract_boq`) in `data_reset_parts()`.
- Rollout: Applies to: a new global register (contract_boq) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links to Contractors, Procurement and Warehouse. The consumers that read it (warehouse supplied/issued/remaining cards, as-built installed, invoices, dashboard progress) are named follow-ups: G-4 (cost baseline) reads the contract price and quantity from it; the warehouse and dashboard cards are wired in the follow-up PR on this row. Not applied: no existing register is changed and no permission is widened.
