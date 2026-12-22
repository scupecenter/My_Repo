# Warehouse materials flow (FINAL-H4)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Contract 0.15.1414. No migration. Derived, read only.

## What it does
`GET /warehouse/materials-flow` returns one row per warehouse item that has a posted movement or a Contract Quantities (BOQ) line:

- boq: sum of `contract_qty` of the current BOQ lines naming the item (null when the caller cannot view that register);
- ordered: the same lines when they name a Procurement order (the rule of the 3-way match), null when the caller cannot view that register;
- received, issued, returned: posted movements (`wh_movements` kinds receipt, issue, return);
- on sites = issued - returned;
- installed: `installed_qty` of the Site Material Reconciliation register (GR-5), matched by item name or code, null when that register is not installed or not viewable.

Flags (received above ordered, received below ordered, tolerance = Finance hub `match_tolerance_pct`, the same rule as the 3-way match): received above BOQ, issued above received, installed above issued, issued to sites and not installed. Nothing is blocked.

## Where it shows
The Flow tab of the Warehouse screen. Requires the Warehouse view; each extra column follows the region rule of its own register.

## Not included
Per-order and per-site breakdown (the order view is in the Finance hub, FINAL-H1), stock valuation, the Reconciliation register itself (GR-5, a separate PR; until it lands the Installed column shows the empty-state note).
