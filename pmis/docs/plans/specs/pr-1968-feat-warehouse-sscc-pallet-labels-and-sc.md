# feat(warehouse): SSCC pallet labels and scan to receive (migration 3550), default OFF

Spec note for PR #1968, extracted from the diff against its base branch (`feat/wh-p2-packing-pallets`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): SSCC pallet labels and scan to receive (migration 3550), default OFF
- Base branch: `feat/wh-p2-packing-pallets`
- Size: 52 files changed, 4238 insertions(+), 23 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2451_asset_qr_labels.sql, 3550_wh_sscc_scan.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /asset-labels-module (`apps/api/src/settings/asset-labels-settings.controller.ts`)
- PUT /asset-labels-module (`apps/api/src/settings/asset-labels-settings.controller.ts`)
- GET /sscc-settings (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- PUT /sscc-settings (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- GET /receipts/:movementId/pallet-labels (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- POST /receipts/:movementId/pallet-labels (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- GET /receipts/:movementId/receive-progress (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- GET /receive-worklist (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- GET /pallet-find (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- PUT /pallets/:id/sscc (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- POST /pallets/:id/scans (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- POST /pallets/:id/receive (`apps/api/src/warehouse-inbound/wh-sscc.controller.ts`)
- GET /asset-lookup (`apps/api/src/warehouse/warehouse.controller.ts`)
- GET /serials (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /settings/asset-labels-module
- /warehouse/inbound/sscc-settings
- /warehouse/inbound/receipts/{movement_id}/pallet-labels
- /warehouse/inbound/receipts/{movement_id}/receive-progress
- /warehouse/inbound/receive-worklist
- /warehouse/inbound/pallet-find
- /warehouse/inbound/pallets/{id}/sscc
- /warehouse/inbound/pallets/{id}/scans
- /warehouse/inbound/pallets/{id}/receive
- /warehouse/asset-lookup
- /warehouse/serials

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited
- whsc.title
- whsc.note
- whsc.company_prefix
- whsc.company_prefix_note
- whsc.extension_digit
- whsc.label_size
- whsc.over_scan
- whsc.over_warn
- whsc.over_block
- whsc.bad
- ui.guard_settings
- whsc.readonly
- whsc.confirm

## Strings added (key names)
- en (55): button_hint, title, close, note, qr_label, scan, copy, copied, copy_failed, copy_hint, print, print_hint, print_labels, sheet_title, sheet_note, size_large, size_medium, size_small, show_url, start, manual_placeholder, add, restart, finish, expected
- ar (55): button_hint, title, close, note, qr_label, scan, copy, copied, copy_failed, copy_hint, print, print_hint, print_labels, sheet_title, sheet_note, size_large, size_medium, size_small, show_url, start, manual_placeholder, add, restart, finish, expected

## Tests added
- asset QR labels module (2450) (`apps/api/test/n128-asset-labels.test.ts`)
- is off by default and the lookups answer 404 while it is off (`apps/api/test/n128-asset-labels.test.ts`)
- needs a reason, switches on with an audit trail, and then finds an item by code or pasted address (`apps/api/test/n128-asset-labels.test.ts`)
- warehouse SSCC pallet labels and scan to receive (`apps/api/test/wh-sscc.test.ts`)
- is off by default and the label settings have safe defaults (`apps/api/test/wh-sscc.test.ts`)
- computes the GS1 check digit and reads the forms a scanner gives (`apps/api/test/wh-sscc.test.ts`)
- the two tables are closed to the app role (read only) and the sequence is not (`apps/api/test/wh-sscc.test.ts`)
- the data reset knows both tables (`apps/api/test/wh-sscc.test.ts`)
- Asset QR labels (`apps/web/src/components/AssetQr.test.tsx`)
- builds ordinary page addresses, with the code encoded (`apps/web/src/components/AssetQr.test.tsx`)
- opens the label, copies the address and prints (`apps/web/src/components/AssetQr.test.tsx`)
- says so when the address cannot be copied (`apps/web/src/components/AssetQr.test.tsx`)
- Asset QR labels switch (N-128) (`apps/web/src/pages/settings/AssetLabelsCard.test.tsx`)
- is off by default; switching it on asks for a reason and then shows it on (`apps/web/src/pages/settings/AssetLabelsCard.test.tsx`)
- SSCC pallet labels and scan to receive (`apps/web/src/pages/whSscc.test.tsx`)
- says it is off by default (`apps/web/src/pages/whSscc.test.tsx`)
- the setting is off by default, refuses a bad prefix and saves with a reason (`apps/web/src/pages/whSscc.test.tsx`)
- scans a pallet, its cartons and serials, flags a stranger, and closes with a discrepancy (`apps/web/src/pages/whSscc.test.tsx`)
- closes a pallet as received when everything was scanned (`apps/web/src/pages/whSscc.test.tsx`)
- prints the label with the SSCC in groups (`apps/web/src/pages/whSscc.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2451_asset_qr_labels/migration.sql`
- `apps/api/prisma/migrations/3550_wh_sscc_scan/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/asset-labels-settings.controller.ts`
- `apps/api/src/settings/asset-labels-settings.service.ts`
- `apps/api/src/warehouse-inbound/wh-sscc.controller.ts`
- `apps/api/src/warehouse-inbound/wh-sscc.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/api/whSscc.ts`
- `apps/web/src/components/AssetQr.tsx`
- `apps/web/src/components/PalletLabels.tsx`
- `apps/web/src/components/ScanButton.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/handlers.whSscc.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseCount.tsx`
- `apps/web/src/pages/WarehouseReceive.tsx`
- `apps/web/src/pages/WarehouseScan.tsx`
- `apps/web/src/pages/settings/AssetLabelsCard.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WhSsccSettings.tsx`
- `apps/web/src/styles/index.css`
- `contracts/openapi.yaml`
- `db/sql/2451_asset_qr_labels.sql`
- `db/sql/3550_wh_sscc_scan.sql`
Tests:
- `apps/api/test/n128-asset-labels.test.ts`
- `apps/api/test/wh-sscc.test.ts`
- `apps/web/src/components/AssetQr.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/AssetLabelsCard.test.tsx`
- `apps/web/src/pages/whSscc.test.tsx`
- `apps/web/src/test/setup.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-asset-qr-labels.md`
- `docs/changelog-fragments/2026-12-02-wh-sscc-scan.md`
- `docs/ops/data-reset.md`
- `docs/spec/2451-asset-qr-labels.md`
- `docs/specs/wh-sscc-scan.md`
