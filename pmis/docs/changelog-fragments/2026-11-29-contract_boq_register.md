## G-1: Contract Quantities (BOQ) (migration 1130)

### إضافة
- the Contract Quantities (BOQ) register: the contracted quantity of each item per package, contractor and site type, the baseline that warehouse factors, progress weights, invoices and the dashboard progress and remaining cards read.

### Rollout
- Applies to: a new global register (contract_boq) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links to Contractors, Procurement and Warehouse. The consumers that read it (warehouse supplied/issued/remaining cards, as-built installed, invoices, dashboard progress) are named follow-ups: G-4 (cost baseline) reads the contract price and quantity from it; the warehouse and dashboard cards are wired in the follow-up PR on this row. Not applied: no existing register is changed and no permission is widened.
