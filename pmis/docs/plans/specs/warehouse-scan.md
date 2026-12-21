# Barcode and serial scan for the Warehouse

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Component `ScanButton` (browser BarcodeDetector, camera, on device), used on the Warehouse items search, the stock search and the serial list of the quarantine exit. EN and AR, hover hint, aria-label. No library and no upload.

## Connections
Registers: Warehouse (items, stock, quarantine exits). Settings, hub D55, gear and quick access, templates, automation, rights: none. Data reset: no table. Not done on purpose: warehouse documents (DN, RN) have no web line editor yet, so there is no serial field there to scan into; the scan button can be put on it when it exists.

## Done (verified 2026-12-09)

- ScanButton component with the on-device detector, EN and AR, hint and label: apps/web/src/components/ScanButton.tsx.
- Used on the warehouse items search, the stock search and the quarantine-exit serial list: apps/web/src/pages/Warehouse.tsx.
- Ops page: docs/ops/warehouse-scan.md.
