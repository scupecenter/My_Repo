# Field offline queue kind 5: checklist ticks (item 5)

Series spec: `field-offline-queue-equipment.md` (kind 1), which names the generic queue registry of main (WH-5) and the rules every kind keeps. This kind adds no migration: the `ui.features.field_pwa.queue_kinds` validator of migration 1991 accepts any lowercase snake_case name, so `checklist_tick` only joins the list of names the settings screen offers.

- Setting: `queue_kinds` gains the offered name `checklist_tick` (default empty = off). Settings > Screens > Field mode, checkbox with a hover hint, EN/AR. No migration, no table, no permission.
- When enabled, every task of the Field mode Tasks tab gains a Checklist button: the checklist of the task (0.15.887), read online and kept on the device like the other lists, each item ticked or unticked. A ticked item shows struck through; a queued tick shows the waiting chip.
- The tab enqueues `{ kind: 'checklist_tick', groupId: task id, label: task and item, payload: { task_id, item_id, done } }`; `lib/fieldChecklist.ts` registers the sender.
- The sender patches through the normal route (`PATCH /tasks/{task_id}/checklist/{item_id}`, `{ done }`). A tick sets a state, so a replay after a lost answer changes nothing. The server checks the person's rights again; a refusal (a removed item, rights changed) needs attention with the server's words. Ticks of one task are sent in order and stop together when one needs attention.
- `useKept` (read online, keep the answer, serve the fresh copy offline) moves from the Field page to `lib/useKept.ts` so the checklist component uses the same read; the page imports it. No behaviour change.

Adding and removing checklist items stays an online feature; the offline kind is the tick only.
