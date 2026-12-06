# Field offline queue kind 4: snag status (item 5)

Series spec: `field-offline-queue-equipment.md` (kind 1), which names the generic queue registry of main (WH-5) and the rules every kind keeps. This kind adds no migration: the `ui.features.field_pwa.queue_kinds` validator of migration 1991 accepts any lowercase snake_case name, so `snag_status` only joins the list of names the settings screen offers.

Scope note: the only status transition a site person may take on a snag is submitting the fix (`POST /snags/{id}/submit`, entry holders); review, approve and reject stay with L2 and are never queued offline (the standing rule of the Field screen). This kind is therefore the fixer's submission with an optional note to the reviewer; the note is recorded in the audit row of the transition.

- Setting: `queue_kinds` gains the offered name `snag_status` (default empty = off). Settings > Screens > Field mode, checkbox with a hover hint, EN/AR. No migration, no table, no permission.
- When enabled, every snag row of the Field mode Snags tab gains a note field and a Submit-with-note button beside the existing Submit fix (which stays as it is, no note).
- The tab enqueues `{ kind: 'snag_status', groupId: snag id, label, payload: { snag_id, note? } }`; `lib/fieldSnagStatus.ts` registers the sender. The group is the snag, so the submission waits behind the queued photos of the same snag and stops with them.
- The submit logic (re-read the state, skip when already in review or closed, attention when cancelled or photos missing, version and Idempotency-Key) is now one shared helper, `sendSnagSubmit` of `lib/fieldSnagStatus.ts`; the original `snag_submit` path of `apiSender` calls the same helper, so the rules live once.
- The note is optional and capped at the 2000 of the route.
