# QR labels for more records (item 4)

One printable label per record, drawn in the browser. Nothing is stored and there is no setting to switch.

## Behaviour

- `components/EntityQr.tsx`: `EntityQrButton` (one label or a sheet of many), `entityLink(kind, ...)` and `recordLabel`. `SiteQr` is a thin wrapper with the same test ids and output.
- A label shows the QR of the normal page address, a large code, the name in English and Arabic and optional extra lines (due date, region, owner). Scanning opens the normal page; someone not signed in is asked to sign in and sees only what their rights allow.
- Where: register record page header, register table bulk action (Labels for selected), company records, the task drawer, Warehouse items (item label and one label per serial), library archive rows (opens the archive list of that type for the site and marks the row, no new route).
- Print layout: a grid of labels per page (`@media print`), shared by the bulk and serial sheets.
- Warehouse serial labels read `GET /warehouse/items/{item_id}/serials` (read only, Warehouse view right, region rules, at most 2000, `truncated` says more exist).

## Tests

`pages/entityQr.test.tsx`, `library.test.tsx` (deep link), `phase4b.test.tsx` (task label), `localSignIn.test.tsx` (route parity).
