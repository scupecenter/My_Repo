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

2026-12-05 (migration 5071, PR #2985): the cap rises from 49/31/43/32 to 52/33/46/34. Two new BEFORE INSERT OR UPDATE OF data, state triggers
(`b_meetings_order_rules`, `b_contract_boq_order_rules`) copy the order's PR / PO numbers onto meetings and contract_boq at write time,
and one AFTER UPDATE OF state trigger (`z_proc_order_refill`) refreshes the stored copies when a Procurement record is approved (F4/F10).
Folding was not clean: neither register has an existing per-register trigger to fold into, and the refill trigger fires on a different event
(a state change, not a data save). Time cap unchanged (250 ms).

## Real-server run (not scheduled yet)

Same as `docs/ops/load-test.md`, on the production-like host after the link work is merged: seed the 1000-site database, then run saves (insert and update of
data, and a state change) of the busiest registers from 100 users, and read the per-trigger time from `EXPLAIN (ANALYZE)` on the same host. Pass when the p95 of a
save is under 2 seconds and the trigger share is under the cap. The date is the owner's call; the run needs no code change.
