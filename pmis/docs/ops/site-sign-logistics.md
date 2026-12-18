# Site Sign (ops)

- Switches: Settings > Registers > Site Sign (`warehouse.site_sign`). Turning `enabled` off stops new
  signings; existing PODs stay readable. Geofence radius 50-5000 m.
- A POD is history: it is never edited. A wrong signing is corrected by signing again against the same
  DN (both PODs stay visible on the DN) and noting the reason.
- Offline phones queue the signing locally and sync on reconnect; `client_op_id` makes a re-send return
  the same POD instead of duplicating it.
- Notifications go to the DN creator and system admins through the central notification engine.
- Claims: a difference auto-opens a claim (switch `auto_claim`, due `claim_due_days`); follow it in Warehouse > Site Sign, move it acknowledged -> resolved/rejected with a note. Turning `boq_check` off stops BOQ matching for new PODs only.
