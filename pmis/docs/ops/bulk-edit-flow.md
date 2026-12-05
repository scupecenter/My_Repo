# One bulk-edit flow

Sites, registers (and the warehouse items, in the follow-up PR) now use the same bulk edit: pick a field, enter one value or tick Clear the value, read the preview (how many change, how many are skipped and why), confirm, watch the progress, read the result (saved, skipped, failed with the reason for each).

- Sites: unchanged steps and wording; the preview, skip reasons and result are the same as before.
- Registers: the Set a field button now shows the preview and the skip reasons (not editable by you, locked, already has the value, already empty), can clear a value, and ends with the result list instead of two toasts.

No new right: each record is saved through its own normal edit path, so rights, locks and field rules stay with the server. No setting: the flow is the one way to bulk edit.

Not applicable, with reason: undo after the bulk edit waits for #1027 (its batches table is not on main); it plugs into the shared result step in a later PR.

Warehouse items (stacked PR): select items in the table, then Edit field (unit, category, serial tracking). Same steps; inactive items are skipped; each item is saved like the Edit form with a fixed reason "Bulk edit of <field>".
