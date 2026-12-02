# B2: computed material reconciliation

Status: draft. Contract 0.15.3300 (migration 3300). Stacked on #980 (GR-5, migration 1144): merge #980 first, then retarget this to main.

## What it does
Per site and item, the figures are derived, never typed (Q7):
- supplied: posted receipts of the item into the warehouse;
- issued and returned: posted DN and RN lines of the site;
- installed: the current approved As-Built quantity of the site (field `q_<code>` of the As-Built item linked to the warehouse item);
- remaining = issued - returned - installed;
- contract quantity: from the Contract Quantities lines (current, approved). Base level stays package x site type x contractor; with `per_site_boq` ON a site's own lines are shown when it has any (`contract_scope` site), else the package level (`package`) (Q8).

The Material Reconciliation form shows the computed table of the record's site (`MatReconPanel`). The typed count (`installed_qty`, `variance_qty`) and the variance reason stay on the record beside it. A typed value over a computed figure is logged with a reason: `POST /warehouse/reconciliation/sites/{site_id}/override` writes audit `mat_recon_override`.

## Switches
Setting `warehouse.reconciliation`, Settings > Registers > Derived values: `computed` ON by default, `per_site_boq` OFF by default. Changed through `admin_set_mat_recon` (System Admin or all-regions delegate of `settings` edit, reason, step-up, If-Match, audit `mat_recon_update`).

## Access
Each figure follows the caller's own register view (warehouse, as_built, contract_boq); a part the caller cannot view is 0 or null, never filled from another source. A site the caller cannot see is 404. No right is widened; no permission key or grant is added.

## New schema
Setting key `warehouse.reconciliation` (guarded triggers) and functions `mat_recon_cfg`, `mat_recon_state`, `admin_set_mat_recon`, `mat_recon_computed`, `mat_recon_override_log` (EXECUTE to pmis_app for state, admin_set, computed and override_log, settings convention). No table, column, policy or role.

## Dashboard follow-up (B1)
Migration 3301: the central warehouse progress of the dashboard (`dash_build_items`, 0544) now divides posted receipts by the contract baseline through `wh_contract_qty_internal` (B1 switch ON and the item has approved current Contract Quantities lines: their total; else the item's own `contract_qty`, as before). The reader is internal (not granted to the application role) because the dashboard build is a published aggregate. Finance controls already read the Contract Quantities lines directly, so nothing moves there.

## Stack
Based on #980 (GR-5) and merged with #1951 (B1). Merge order: #1951, #1953, #1955, #980, then this.

## Not in this PR yet
- Delivery confirmation computed from DN plus receipts: owned by G-12 on #980, reuse `mat_recon_computed`; not duplicated here.
- Bulk and retro entry of pre-system figures: the register has its import template (`TPL-MATERIAL-RECONCILIATION`); a register map for the historical Master load and the retro marker with no blocking on missing fields are still to build.
- A DB behaviour test with real movements. API and SQL were not run in the builder environment (no database or dependencies).
