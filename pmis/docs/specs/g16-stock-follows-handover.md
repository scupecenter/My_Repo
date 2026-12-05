# G-16: warehouse stock follows the handover

Contract 0.15.8064, migration 8064. Builds on the handover package work (G-14, spec in PR #1970, migrations 3620-3639): both read the handover task; this change needs nothing from G-14 to run. Nothing was run against a database. Type-check not verified locally; CI is the gate.

## What it does
- Setting `warehouse.handover_close` {enabled (false), task ("D17"), tolerance (0)}. Written only by `admin_save_warehouse_handover_close` (admin.settings edit, reason, If-Match, audited). Off: nothing is derived or shown.
- Handover event: the configured task is approved for the site (D17 = launch, material reconciliation, HOTO package, O&M acceptance). Handover date = its actual date, else approved date. The code is a setting, so it can point at any other task.
- `warehouse_handover_close(site)`: per site and Warehouse item with posted stock: issued (DN, qty approved else qty), returned (RN), adjusted (ADJ of the site, signed), net = issued - returned + adjusted, used = approved As-Built quantity of the site for the As-Built item linked to the item (Q74), variance = net - used.
- State: closed (within tolerance), surplus (net above used), shortfall (net below used), no_usage (no As-Built quantity yet: stays open, nothing guessed).
- "Closed automatically": the closing is a derived reader, so it exists the moment the task is approved and cannot drift from the movements or the As-Built record. Nothing is written to a movement, warehouse_site_qty or a register.
- Manual adjustment kept: a site adjustment movement (existing ADJ document, own approval) moves `adjusted` and so the variance; a corrected As-Built record moves `used`.
- Shown on the site (card under the summary strip) with the variance per item, linked to the site. Settings: Registers > Contractors, next to the warranty cards. EN + AR.

## Open points (defaults chosen)
- "Used" comes from the As-Built register only. Items with no linked As-Built item show no_usage. Another usage source (for example the material reconciliation report D17_RECON) needs a field to read; not invented here.
- Warehouse-wide view: Warehouse > Stock at handover tab (all visible sites, biggest variance first, filter by state), from the same endpoint without site_id.

## New objects
No table, no permission key, no role. EXECUTE for pmis_app on the reader and the writer (admin_save_* convention).
