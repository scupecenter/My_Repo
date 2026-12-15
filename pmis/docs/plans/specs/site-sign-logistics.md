# Site Sign and site logistics (ISDP-04)

Status: built in the warehouse receipt carrier (migration 12226, contract 0.15.12226).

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
If-Match, audited), warehouse grant (create to sign, region read to list), RLS forced, app role read-only.
