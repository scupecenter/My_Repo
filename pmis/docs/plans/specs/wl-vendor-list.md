# WL vendor from the WLVendor list (audit B1)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

## Done (verified 2026-12-09)

Problem: the WL vendor of a region (`warehouse_region_vendors`) and of a need rule (`quantity_rule.wl_vendor`) was the fixed pair Cambium / Intracom in the table CHECK, two SQL functions, the API zod schemas and the Warehouse picker. A new vendor needed a migration, while the as-built register already used the WLVendor list.

Design (reuse, nothing new to maintain):
- The existing WLVendor list catalogue (Settings > Registers > Lists) is the single source. Add, rename, reorder and deactivate there.
- Migration 0912 drops the CHECK; `admin_save_region_vendor` and `wh_need_rule_errors` accept an active value of that list and answer `not_in_list` otherwise. Additive; Cambium and Intracom stay in the list, so existing rows and rules keep their meaning. `wh_need_rule_errors` changes from IMMUTABLE to STABLE because it reads list_values.
- The need-quantity logic (`wh_site_need_lines`) is unchanged: it compares the stored text.
- API: `wl_vendor` is a trimmed string (1 to 60); the database decides validity. Openapi 0.15.912.
- Web: the region vendor picker (Warehouse > Gaps) shows the active values of the list; a stored value that was deactivated stays selectable until changed.

Not changed: grants, RLS, who may edit a region vendor (admin right on the item master, reason, version, audit).
