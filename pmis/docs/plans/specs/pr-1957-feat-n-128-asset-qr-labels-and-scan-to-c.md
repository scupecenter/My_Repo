# feat(N-128): asset QR labels and scan-to-count (module off by default)

Spec note for PR #1957, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(N-128): asset QR labels and scan-to-count (module off by default)
- Base branch: `main`
- Size: 34 files changed, 1545 insertions(+), 19 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2451_asset_qr_labels.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /asset-labels-module (`apps/api/src/settings/asset-labels-settings.controller.ts`)
- PUT /asset-labels-module (`apps/api/src/settings/asset-labels-settings.controller.ts`)
- GET /asset-lookup (`apps/api/src/warehouse/warehouse.controller.ts`)
- GET /serials (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /settings/asset-labels-module
- /warehouse/asset-lookup
- /warehouse/serials

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited

## Strings added (key names)
- en (55): button_hint, title, close, note, qr_label, scan, copy, copied, copy_failed, copy_hint, print, print_hint, print_labels, sheet_title, sheet_note, size_large, size_medium, size_small, show_url, start, manual_placeholder, add, restart, finish, expected
- ar (55): button_hint, title, close, note, qr_label, scan, copy, copied, copy_failed, copy_hint, print, print_hint, print_labels, sheet_title, sheet_note, size_large, size_medium, size_small, show_url, start, manual_placeholder, add, restart, finish, expected

## Tests added
- asset QR labels module (2451) (`apps/api/test/n128-asset-labels.test.ts`)
- is off by default and the lookups answer 404 while it is off (`apps/api/test/n128-asset-labels.test.ts`)
- needs a reason, switches on with an audit trail, and then finds an item by code or pasted address (`apps/api/test/n128-asset-labels.test.ts`)
- Asset QR labels (`apps/web/src/components/AssetQr.test.tsx`)
- builds ordinary page addresses, with the code encoded (`apps/web/src/components/AssetQr.test.tsx`)
- opens the label, copies the address and prints (`apps/web/src/components/AssetQr.test.tsx`)
- says so when the address cannot be copied (`apps/web/src/components/AssetQr.test.tsx`)
- Asset QR labels switch (N-128) (`apps/web/src/pages/settings/AssetLabelsCard.test.tsx`)
- is off by default; switching it on asks for a reason and then shows it on (`apps/web/src/pages/settings/AssetLabelsCard.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2451_asset_qr_labels/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/asset-labels-settings.controller.ts`
- `apps/api/src/settings/asset-labels-settings.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/components/AssetQr.tsx`
- `apps/web/src/components/ScanButton.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseCount.tsx`
- `apps/web/src/pages/WarehouseScan.tsx`
- `apps/web/src/pages/settings/AssetLabelsCard.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/styles/index.css`
- `contracts/openapi.yaml`
- `db/sql/2451_asset_qr_labels.sql`
Tests:
- `apps/api/test/n128-asset-labels.test.ts`
- `apps/web/src/components/AssetQr.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/AssetLabelsCard.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-asset-qr-labels.md`
- `docs/spec/2451-asset-qr-labels.md`
