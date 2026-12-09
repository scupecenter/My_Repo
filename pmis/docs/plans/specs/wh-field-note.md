# Warehouse field note (10c)

Draft spec. A field engineer on a site records a quick goods receipt or issue from the Warehouse page, on the web, without opening the register.

## Flow

- A **Field note** button on the Warehouse movements tab opens a dialog.
- Kind: receipt (RN) or issue (DN); both are site documents (te_rn / te_dn).
- Order picker (optional): the approved procurement orders (`GET /registers/procurement/records`, type po, state approved). Picking an order fills the site from the order's site and the remark with the order code.
- Item picker: the warehouse item master. Picking an item shows its unit (read only) and pre-fills the quantity with the item's last movement quantity; when no order set the site yet, the site of the item's last movement is suggested.
- Site: the site list; required.
- Reason and remark; the reason is the approval-trail reason of the dialog.
- Save posts through the existing `POST /warehouse/movements`; the document waits for the normal approval. Stock changes only on the final approval.

## Out of scope

- Task/snag link through entity-relations: `GET /entities/{kind}/{id}/related` is read only; no relation write endpoint exists, so the link is not offered. When a write endpoint lands, the document type can be suggested from the task type.
- Document attach: the movements endpoint takes no attachments.
- Mobile app.

## Files

- `apps/web/src/pages/WarehouseFieldNote.tsx` (dialog), `apps/web/src/pages/Warehouse.tsx` (button and mount), `apps/web/src/api/warehouse.ts` (`useCreateMovement`), `apps/web/src/mocks/handlers.warehouse.ts` (mock POST /warehouse/movements), i18n `wh.fn_*` (en/ar), `apps/web/src/pages/warehouseFieldNote.test.tsx`.
