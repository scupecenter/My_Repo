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

Raised by one (R-b, migration 2090): `b_register_links_required` (BEFORE UPDATE OF state) refuses a submit while a required link is empty. It acts only on the move out of Entry, so it cannot be folded into a trigger that runs on every data save; total 49 to 50, update 43 to 44, the other kinds unchanged.

The replay does not see triggers made by a loop with `format()` (the `custom_validate_<key>` family and the audit trigger); the database test allows for them.

## Real-server run (not scheduled yet)

Same as `docs/ops/load-test.md`, on the production-like host after the link work is merged: seed the 1000-site database, then run saves (insert and update of
data, and a state change) of the busiest registers from 100 users, and read the per-trigger time from `EXPLAIN (ANALYZE)` on the same host. Pass when the p95 of a
save is under 2 seconds and the trigger share is under the cap. The date is the owner's call; the run needs no code change.
