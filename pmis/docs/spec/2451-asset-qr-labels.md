# Asset QR labels and scan-to-count (N-128)

Generic names. Off by default. The labels store nothing and send nothing. No new table, no new permission key, no grant widening.

## What it does
- Settings > Registers > Columns has a card "Asset QR labels" (setting `asset_labels.module`, default `{"enabled": false}`). A System Admin or an all-regions settings delegate switches it, with a reason and an audit row.
- When it is ON:
  - Every warehouse item row gets a QR button. The sheet shows the code, the names in both languages and the address, with Copy and Print. The Items tab has a "Print labels" button for the current list, in three sizes.
  - An equipment record (register `tools_equipment`) gets the same button, using `equipment_no` as the code.
  - A serial label opens `/warehouse/scan/:code`, which shows the serial, its status, delivery and return notes, and links to the item.
  - The Warehouse has a "Count by scan" tab: scan items or serials, compare with the book balance, review, and finish with an adjustment document.
- When it is OFF: none of these show, and the two new endpoints answer 404.

## Rules kept
- A scan opens an ordinary page. Rights are the normal ones: a person who cannot see the page does not see it by scanning. A signed-out phone goes to sign-in and comes back.
- Counting creates one `adj` document through the existing movements endpoint, so it waits for the normal approval. Nothing changes stock before that.
- Serial-tracked items are counted by serial and never adjusted here (the movements function rejects serial adjustments). Missing and unexpected serials are listed for a hand check.
- `/warehouse/serials` returns at most 1000 rows; the Count tab says so when the list is cut.

## Built (migration 2450, prisma 2451, contract 0.15.2450)
- SQL: setting row, guarded triggers, `asset_labels_module_json()`, `admin_set_asset_labels_module(boolean, text, integer)`. The prisma and db/sql files are byte-identical.
- API: `GET/PUT /settings/asset-labels-module`, `GET /warehouse/asset-lookup?code=` (an item code, a serial, or a pasted label address), `GET /warehouse/serials`.
- Web: `AssetQr` component, `WarehouseCount`, `WarehouseScan`, the Settings card, EN and AR strings, mock handlers.
- Tests: `apps/api/test/n128-asset-labels.test.ts`, web tests for the label, the card and the i18n key checks.

## Plan
1. Migration and setting door. 2. Lookup and serial endpoints and the contract. 3. Label component and print rules. 4. Count and scan pages. 5. Settings card, strings, mocks. 6. Tests and checks. CI is the gate for the API tests.

## Open for correction
- The card sits on Settings > Registers > Columns because the item columns are there.
- The label carries the address only; it has no photo or logo.
