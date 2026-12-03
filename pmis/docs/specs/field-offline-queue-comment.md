# Field offline queue kind 3: comments (item 5)

Series spec: `field-offline-queue-equipment.md` (kind 1), which names the generic queue registry of main (WH-5) and the rules every kind keeps. This kind adds no migration: the `ui.features.field_pwa.queue_kinds` validator of migration 1991 accepts any lowercase snake_case name, so `comment` only joins the list of names the settings screen offers.

- Setting: `queue_kinds` gains the offered name `comment` (default empty = off). Settings > Screens > Field mode, checkbox with a hover hint, EN/AR. No migration, no table, no permission.
- When enabled, every task of the Field mode Tasks tab (the person's own tasks, the copy kept on the device) gains a Comment button: one line of text (up to the 4000 of the comment route), queued on the device.
- The tab enqueues `{ kind: 'comment', groupId: task id, label: site code and task name, payload: { task_id, body } }`; `lib/fieldComment.ts` registers the sender.
- The sender posts through the normal route (`POST /tasks/{task_id}/comments`, body only, no mentions, no thread keys) with the action id as Idempotency-Key. The server checks the person's rights again; a refusal needs attention with the server's words and writes nothing. Comments of one task are sent in order and stop together when one needs attention.
- Replies, field comments and mentions stay online features; the offline kind is a plain comment only.

Same idempotency limit as kind 2 (the in-memory key of the API until item A.6 lands); a replay after a lost answer could post the comment twice.
