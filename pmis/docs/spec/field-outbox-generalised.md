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

## Step 5: checklist ticks (queue kind `checklist_tick`, built in #1877 on the `queue_kinds` list of migration 9552)
- Kind `checklist_tick`, group = the task id (ticks of one task go in the order made). Payload `{ task_id, item_id, done }`. Sent with `PATCH /tasks/{task_id}/checklist/{item_id}` and `{done}`. Setting a value is repeatable, so a replay changes nothing; the action id is still sent as the Idempotency-Key.
- The Field task list shows a checklist button only while `checklist_tick` is in `field_pwa.queue_kinds` (Settings > Screens > Field mode, default off). The list is kept on the device like the other lists; items show the state they will have once the waiting ticks are sent (the last tick of an item wins), with a count and a note, and are read only when the person cannot edit the checklist.
- The server checks the rights of the person again on every tick; a refused tick needs attention with the server words and holds the later actions of that task.
- No migration of its own: the `queue_kinds` key comes from 9552 (#1857). No new table, role, grant or permission. Not in this step: adding or removing checklist items.
- Folded in from #1657 (same feature, switch design `checklist_outbox`, migration 1605, not used): the optimistic item state, the count, the note and read-only text, English and Arabic wording, and its component/page/queue tests.
