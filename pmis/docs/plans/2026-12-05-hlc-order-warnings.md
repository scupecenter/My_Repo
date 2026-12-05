# HLC order warnings (G-C6, migration 4206, contract 0.15.4994)

Gap G-C6 of the registers review (2026-12-05): grid power has `gecol.order_warnings`, optical fiber had only two hardcoded blocking date rules.

## What changes
- Setting `hlc.order_warnings` `{enabled, chains, version}`, seeded OFF, draft chain `hlc_approval_date, link_received_date, installation_date, tx_link_tested_date, in_service_date` (the active HLC date fields; `request_date` is retired since 0042).
- `hlc_order_warnings(jsonb)` adds reviewer warning code `hlc_order` (never blocking) through the `reg_warnings(uuid)` wrap.
- `GET`/`PUT /settings/hlc-order-warnings`, admin only, ETag / If-Match, reason, audited as `hlc_order_warnings_update`.
- Settings > Registers > HLC order warnings (EN/AR), mock handlers and tests.

## Unchanged
The two blocking rules (TX test before installation, in service before TX test). No role, grant, permission key or table access change. Additive migration. The order is a draft until the HLC team confirms it.
