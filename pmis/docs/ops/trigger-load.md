# Trigger load of a register save

A save of a register record runs the row triggers of `register_records`: the audit, the outbound events, the link guards, the derived fields, the roll-ups and
the task source (and the state rules, which only run when the state changes). Each one is a function call and often a few queries, so the count and the
time are part of the "pages under 2 seconds" target.

## Measure

```
node scripts/trigger-inventory.mjs            # the row triggers that are live after all migrations, and how many run on each kind of save
node scripts/trigger-inventory.mjs --json
```

`apps/api/test/trigger-budget.test.ts` runs in the normal suite. It reads one real save with `EXPLAIN (ANALYZE)`, which reports the time of every trigger, and prints the
slowest five.

## Cap

`docs/ops/trigger-budget.json` holds the cap: the number of row triggers that run on an insert, on any update, on a save of the data, on a delete, and the time one
save may spend in triggers. The test fails when a migration adds a trigger past the cap. To add one, fold its rule into an existing trigger function (the links and the
state rules are the usual homes), or raise the cap in the same PR and say why. The cap only goes down by itself: when a PR removes triggers, lower the numbers.

The replay does not see triggers made by a loop with `format()` (the `custom_validate_<key>` family and the audit trigger); the database test allows for them.

## Raises

- 2026-12-05 (4160–4163, AH-71 group (a), G-B05/G-B06/G-B07/G-B03): +3 row triggers on `register_records` (total 49 → 52, insert 31 → 34, update 43 → 46, data_save 32 → 35): `b_table_link_rules` (entry-time check of the table links), `b_fa_entry_links` (entry-time check of the Car Dispatcher / Financial Advances links), `b_contractor_link_rules` (entry-time check of the contractor/company links). Each is gated to its registers (a WHEN clause, or an empty loop for other registers), so a save of any other register runs one extra indexed lookup at most; the timed save in the budget test is a Procurement record, which none of the three touches. If open PR #2939 (5068, `z_link_trigger_on_change`) merges first, rebase the cap: its +1 trigger raises the replay to 53/35/47/36.

## Real-server run (not scheduled yet)

Same as `docs/ops/load-test.md`, on the production-like host after the link work is merged: seed the 1000-site database, then run saves (insert and update of
data, and a state change) of the busiest registers from 100 users, and read the per-trigger time from `EXPLAIN (ANALYZE)` on the same host. Pass when the p95 of a
save is under 2 seconds and the trigger share is under the cap. The date is the owner's call; the run needs no code change.
