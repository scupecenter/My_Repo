# Committed cost from purchase orders (DB-F4)

- Migration 1054 adds the optional fields `po_value` (number) and `po_currency` (list Currency) to the Procurement register. Same codes as the company status orders spec, so whichever lands second does nothing.
- `GET /finance-hub/budget`: every line gets `committed` (sum of `po_value` of the approved, current, not Cancelled orders of the site, or of the contractor or supplier) and `committed_other_currency`; the report gets `committed_included`.
- Same reader rule as advances: the Procurement register view and its regions. Without it the committed cost stays empty. No permission change.
- Not converted between currencies: an order in another currency is counted, not added.
- Finance hub table: "Committed" under the planned amount, with a hover hint. Actual cost is unchanged (invoices plus advances): committed is a separate figure.
- Contract 0.15.1059. SQL of the budget report runs in CI only.
