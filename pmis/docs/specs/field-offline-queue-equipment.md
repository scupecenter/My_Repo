# Field offline queue: more kinds of action (item 5)

Spec of the series. The generic queue landed on main (WH-5): `FieldAction` carries `groupId`, `label` and `payload`; `groupOf` and `labelOf` read them with the snag fields as the fallback; `lib/fieldSync.ts` holds `registerFieldSender(kind, sender)`, and `apiSender` sends a registered kind and maps its error to the shared outcome. Each kind is one PR on top of that: one sender module, one setting name, one tab or button, tests, i18n.

Kinds, in order:
1. Equipment check-out / check-in with scan: PATCH of the Tools & Equipment register record (custodian, custody_date, equipment_status) through the existing register route; the scan only resolves a code to a record (scanTarget helper, PR #1558). No table.
2. Receiving against a PO.
3. Comments.
4. Snag status.
5. Checklist ticks.

Rules for every kind: queued on the device only after the person pressed the button; the action id is the Idempotency-Key; the server checks rights again at send time; a refusal (403/404/409/412/413/422) needs attention with the server's words and never overwrites; later actions of the same group wait behind one that needs attention; no new table, no new permission; text EN/AR; the queue-size limit of the existing Field setting applies.

## Kind 1: equipment custody (check-out / check-in)
- Setting: `ui.features.field_pwa.queue_kinds` (list of enabled kind names, default empty = off). Settings > Field mode, checkbox with a hover hint, EN/AR. Migration 1991 adds the key to the seed and the validator of `ui.features` (array of up to 20 lowercase snake_case names, patched in place, idempotent; owner and definer-only grants of `ui_features_seed()` and `ui_features_validate(jsonb)` restored to `pmis_definer`). No new table, no new permission.
- Equipment tab appears in Field mode only when `equipment_custody` is enabled. Scan or type a code; `scanTarget` resolves it to a Tools & Equipment record (exact code first).
- The tab enqueues `{ kind: 'equipment_custody', groupId: record id, label, payload: { op, person, code } }`; `lib/fieldCustody.ts` registers the sender for the kind.
- The sender reads the record, then PATCHes it through the existing register route with the read version and the action id as Idempotency-Key. Fields: custodian, custody date (the day it was pressed), equipment status.
- Skips if already in the wanted state. Check-out of an item another person holds is refused as `held_by_other` and shown for attention; nothing is overwritten. Server re-checks the user's rights as for any edit.
