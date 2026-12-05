# Field outbox, generalised (WH-5, step 1)

Status (checked against main 2026-12-04): built, code found: `apps/api/src/mail/outbox-mail.ts`, `apps/web/src/lib/fieldOutbox.ts`.

No migration, no API change, web only. The Field queue (0.15.340) was keyed by snag and knew two kinds. This step makes it carry any kind, so the next steps can add kinds one PR each: equipment check-out/in with scan, receiving against a PO, comments, snag status, checklist ticks.

## Rules
- `FieldAction` gains optional `groupId` (what the action belongs to), `label` (text shown) and `payload` (plain JSON). `snagId` and `snagLabel` stay and are now optional. Old actions already stored on devices read unchanged: `groupOf` falls back to `snagId`, `labelOf` to `snagLabel`.
- Ordering and blocking use the group: when an action of a group needs attention, the later ones of the same group get `earlier_failed`. Actions of other groups still go.
- A kind is sent by a sender registered with `registerFieldSender(kind, fn)`; the snag kinds keep their code. The shared `outcomeOfError` maps 401 to stop, 403/404/409/412/413/422 to attention with the server's words, anything else to retry. The idempotency key is still the action id.
- A kind with no sender (written by another app version) goes to attention as `unknown_kind`; nothing is dropped or sent blind.
- The queue size and photo limits of the Field setting apply to every kind. Nothing is a permission: the server checks rights when the action is sent.

## Next steps (one PR each)
1. Equipment check-out/in with scan. 2. Receiving against a PO. 3. Comments. 4. Snag status. 5. Checklist ticks. Each registers a sender and adds its Field screen entry.

## Step 3: comments (migration 1595, contract 0.15.1595)
- Kind `comment`, group `task-{id}` (comments of one task go in the order written). Payload `{ taskId, body }`, body up to 4000 characters. Sent with `POST /tasks/{id}/comments`, the action id as `Idempotency-Key`.
- Both comment POSTs (task, register record) accept `Idempotency-Key`: the same key and body returns the first comment, the same key with another body is 422.
- The Field task list shows a comment button only while `field_pwa.comments_outbox` is true (Settings > Screens > Field mode, default false). The queue list shows the kind as "Comment".
- Not in this step: comments on register records from the Field screen (the endpoint is ready for it), mentions, replies.

## Step 2: receiving against a PO (migration 1596, contract 0.15.1596)
- Kind `po_receipt`, group `po-{orderId}`. Payload `{ orderId, docNo?, remark?, lines: [{ item_id, qty, item_label? }] }`. Sent as a `pl` document: `POST /warehouse/movements` with `procurement_order_id`, the action id as `Idempotency-Key` (the endpoint accepts it: same key and body returns the first document, same key with another body is 422).
- The Field screen shows a Receive tab only while `field_pwa.receiving_outbox` is true (default false). Orders come from `GET /registers/warehouse/order-options`, items from `GET /warehouse/items`, both kept on the device like the other lists.
- The document waits for the normal Warehouse approval; stock posts only then. Serials, quarantine condition and partial approval stay in the Warehouse screen.

## Step 1: equipment check-out and check-in with scan (migration 1597, contract 0.15.1597)
- Kind `equip_custody`, group `eq-{recordId}`. Payload `{ recordId, equipmentNo, mode: out | in, userId, date }`. Check-out writes `equipment_status` InUse, `custodian` the signed-in user and `custody_date`; check-in writes InStore and clears `custodian`.
- No check-out endpoint exists, so the sender uses the register's own: `GET .../versions` (the newest version decides), `POST .../versions` when the newest is approved (a record is edited only in entry), `PATCH` with If-Match, `POST .../submit`. The change then waits for the two approval levels like any edit made online.
- Safe to replay: each run reads the newest version first. Already in the wanted state and submitted: done. In entry and in the wanted state: only submitted. Waiting for approval with another value (in_review, in_approval) or voided: needs attention, the person decides.
- The Equipment tab shows only while `field_pwa.equipment_outbox` is true (default false). Items come from `GET /registers/tools_equipment/records` (200 newest), kept on the device. Find by equipment number or serial number, typed, scanned with the camera, or from a hardware scanner.
- Not in this step: handing an item to another named person, calibration dates, creating items.
