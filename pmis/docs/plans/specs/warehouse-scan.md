# Barcode and serial scan for the Warehouse

Status: built (draft PR). Ops page: docs/ops/warehouse-scan.md. Contract: no change. Migration: none.

Component `ScanButton` (browser BarcodeDetector, camera, on device), used on the Warehouse items search, the stock search and the serial list of the quarantine exit. EN and AR, hover hint, aria-label. No library and no upload.

## Connections
Registers: Warehouse (items, stock, quarantine exits). Settings, hub D55, gear and quick access, templates, automation, rights: none. Data reset: no table. Not done on purpose: warehouse documents (DN, RN) have no web line editor yet, so there is no serial field there to scan into; the scan button can be put on it when it exists.
