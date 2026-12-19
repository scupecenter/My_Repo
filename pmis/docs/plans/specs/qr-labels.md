# Spec: QR labels and scan to open (ENG-5, migration 1449, contract 0.15.1449)

## Goal
Print a QR label for a tool or equipment record and for a warehouse item, and open the record by scanning it. Reuse the site QR sheet and the camera scan button already in the product.

## Design
- One setting `qr.labels` {enabled, register_keys, warehouse_items, show_names, size}, off by default, guarded like the other switches (`settings_guarded_keys`; changes only through `admin_save_qr_labels`: System Admin, reason, step-up, If-Match, audit). `qr_labels_json()` returns it; `GET /qr-labels` serves the non-secret switch to any signed-in user.
- `QrLabelButton` is the shared sheet; `SiteQrButton` is now a thin wrapper with the same test ids and texts.
- `scanTarget(value)`: same-origin address becomes a path to open; anything else is a search word. No other site is followed.
- Warehouse reads `?q=` as the initial item search so an item label opens the filtered list.

## Not in this change
- No token or signed link, no label stored on the server, no bulk sheet of many labels (follow-up if wanted), no change to who can open a record.

## Tests
Web: scan target, setting (step-up, version, validation), Settings screen, item label sheet; the site QR test is unchanged. SQL and API tests are not run locally (no database); CI is the first run.
