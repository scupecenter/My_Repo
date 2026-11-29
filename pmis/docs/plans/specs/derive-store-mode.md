# Derive store mode (LH-14, R3-29)

Problem: a derived value (a value a register shows from another register, migration 0363) was always computed when read, so nothing could sort or filter on it.

Design (migration 1193, additive, no change to any permission, policy or grant of a role):
- A rule in the setting `derive.rules` gets the optional key `mode`: `show` (default, today's behaviour, nothing stored) or `store`. Edited in Settings > Registers > Derived values; validated by `admin_save_derive_rules` (patched in place; reason, If-Match and audit unchanged).
- The match of a rule is now one function, `derive_compute(rule, record)` (moved out of `derive_values`, logic unchanged), used by both modes.
- `derive_stored` (rule key, target entity, value, time) and `derive_events` (dirty queue). Triggers queue the target when a target record changes, the targets of the same site or the link field when a source record changes, and every target of a store rule when the rules change (stored values of a rule that left store mode are removed).
- `derive_refresh()` drains the queue in the hourly job tick (same lock and transaction as the notification policy tick), and `derive_values()` refreshes the targets it is asked about first, so a shown value is never behind a known change.
- What a reader sees is the same in both modes: only the configured value, target records the caller may read, no permission on the source register, and the `derive_disclosed` audit. The app role reads and writes neither table.
- A value that must stay view-only is left in `show`.

Rollout: applies to every derive rule (each can be switched in Settings; all existing rules stay `show`, nothing changes until an admin switches one). Not applicable: values that are not derive rules (roll-ups are LH-7, stored from the start).
Follow-ups named: use the stored value as a list column, sort and filter on it, and export it.

## List column, sort, filter, export (migration 1199)
- Only `store` rules are columns: web column `d:<output>` (hidden by default), value from `derived[output]` (a party value reads as its name).
- Sort `sort=derive:<output>` / `-derive:<output>`: the queue is drained first, records with no value come last, the cursor is an offset. Text order.
- Filter field `derive:<output>`: text. Export: view export column `derive:<output>` and the selected-rows CSV.
- Read rule unchanged: whoever may read the target record sees the value, as in `derive_values`. The names come from the source field's label (or the output name).


Read rule (strictest): the column and its values need the view right of the SOURCE register for all regions (`wf_actor_regions(module, 'view')`), the same rule as the LH-7 roll-ups, besides reading the target record. A caller without it sees no column and no value, so sort and filter reveal nothing of the source. Covered by the DB security test in `derive-store.test.ts`.
