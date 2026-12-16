# Site Sign and site logistics (ISDP-04)

Status: built in the warehouse receipt carrier (migration 12233, contract 0.15.12233).

A delivery note (DN, warehouse movement `te_dn`/`cw_dn`) is signed at its site: Warehouse > Site Sign.
The signer picks the DN, scans each item barcode/QR (camera where the browser supports it, typed code
always), confirms received and damaged quantities, packaging condition, contract / project / work-order
references, vehicle and driver, photos, GPS and signature. The POD (`POD-00001`) stores expected against
received for every DN line; status is derived: `signed`, `partial`, `discrepancy` (short with damage, or
over-receipt when allowed). Signing outside the geofence radius (default 300 m from the site point) is
recorded with its distance and notified, never refused silently; no GPS is `no_gps`.

Connections: warehouse movements/items (no parallel stock engine; stock still moves only through
`wh_movements`), sites (point + region), procurement order of the DN, central notifications
(`notify_emit`: `site_sign_signed`, `site_sign_partial`, `site_sign_discrepancy`,
`site_sign_outside_geofence`), dashboard/report summary (`GET /warehouse/site-sign/summary`), AI/Ask
draft (`POST /warehouse/site-sign/ask-draft`, draft only, never writes), mobile/offline queue with
`client_op_id` idempotency, settings (Settings > Registers > Site Sign, System Admin, reason, step-up,
If-Match, audited), warehouse grant (create to sign, view to read list/summary/DN/claims in the service and in the database doors, region RLS on top), RLS forced, both app roles read-only on the tables.

Completion (same carrier, migration 12233): each line is matched against the BOQ (`contract_boq` register: contract quantity for the warehouse item and contract reference, cumulative site receipt before this POD; `matched` / `over` / `no_boq` stored per line and on the POD, BOQ-over is a discrepancy). A short, damaged, over or BOQ-over signing auto-opens an explicit claim (`CLM-00001`, due in `claim_due_days`) when `auto_claim` is on; a claim can also be raised by hand against any POD and moves open -> acknowledged -> resolved/rejected (warehouse edit right, audited, central `site_sign_claim` notification). Typed logistics links are stored per POD (`site_sign_links`): shipment (the DN movement + shipment reference), reservation consumed / partially consumed with the remainder open on the DN, task consumption (good quantity against the task / work-order reference), return (a validated RN movement of the same site, also listed on the DN view), and the BOQ match per item. Settings add `boq_check`, `auto_claim`, `notify_claim`, `claim_due_days` (1-90).
