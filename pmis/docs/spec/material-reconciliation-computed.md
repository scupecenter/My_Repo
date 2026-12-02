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

## Open in this PR
- Follow-up promised earlier: `dash_build_items` (543) and finance-controls to read the contract quantity through B1's `wh_contract_qty`; B1 (#1951) and this branch do not share a base, so this lands after both merge.
- Delivery confirmation computed from DN plus receipts (Q7) is not yet wired to the register's Delivery rows.
- Retro and bulk import of pre-system figures is not in this PR.
- API and SQL were not run in the builder environment (no database or dependencies).
