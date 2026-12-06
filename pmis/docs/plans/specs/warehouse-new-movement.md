# Warehouse: new delivery or return note screen (step 9)

Status: built locally on `feat/wh-new-movement`. Draft PR held until the GitHub freeze ends.

Source: `docs/plans/2026-10-31-dismantle-stream-views-documents.md`, item 9 ("movement creation screen pending"). Owner approval relayed 2026-12-04.

## What it does
A "New document" button on the Movements tab of the Warehouse screen opens a dialog to create any of the seven document types: a TE or CW delivery note (DN) or return note (RN) for a site, a packing list (PL), an opening balance (OPEN) or an adjustment (ADJ, negative quantities allowed). Fields: type, site (DN and RN only), document number (empty takes the next number), date, procurement order, condition, reason (ADJ and OPEN), remark, and per line item, quantity, approved quantity, condition and serial numbers (one per line). The server checks stock, serials and who may create; a stock refusal shows its own message. It posts to the existing `POST /warehouse/movements` (contract 0.4.8).

## Reuse
- API, grants, document numbering, stock check and L2 approval: unchanged. The document is pending and moves no stock until posted.
- `FormDialog`, `SitePicker`, `DateInput`, `useWhItems`, the Warehouse movement list (refreshed after save).
- Shown only to an administrator or a user with the create grant (same rule as the quarantine exit). The server still decides.

## Excluded
quarantine exits (own dialog), reversal (own panel), the register page for the Warehouse record.

## Errors
`insufficient_stock` shows its own message; other problems use the shared error text.

## Tests
`warehouseNewMovement.test.tsx` (types in EN/AR, submit gating, one item once, post body, stock error). `warehouse.test.tsx` and `warehouseP7.test.tsx` still pass.
