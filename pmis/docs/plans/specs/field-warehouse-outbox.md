# ENG-6: offline queue reuse for warehouse notes

## Why
The Field mode queue (0.15.340) already stores actions on the device, sends them in order and refuses nothing the server would accept. Warehouse delivery and return notes are made on site with a weak signal. This reuses that queue; it adds no second queue.

## What
- Setting: key `warehouse_outbox` in the section `field_pwa` of `ui.features` (default false). Edited in Settings > Screens > Field mode.
- Queue: action kind `wh_movement` carrying the draft note (type, site, lines, reason). Own group in the sync rules: it never blocks, and is not blocked by, a snag action.
- Sender: `POST /warehouse/movements` with the action id as `Idempotency-Key`. The route now accepts that header (same `IdempotencyService` as the snag submit).
- Screen: Stock tab in Field mode (type, site, item code typed or scanned with the existing ScanButton, quantities, reason up to 200 characters).

## Not in this step
- Quarantine exits, adjustments, PL and OPEN documents offline (same sender, a later step if wanted).
- Items and sites beyond the copy on the device.
- A database table for idempotency keys (in memory today, stated limit).

## Permissions
None changed. No table, role, row-level rule or grant. The queued note is checked by the same API rules when it is sent.

## Tests
Web: queue sync rules for a note, the Stock tab component, settings page, i18n parity. API: the existing field and ui-features seed tests were updated for the new key. SQL migration could not run locally (no PostgreSQL); CI is the first run.
