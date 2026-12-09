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

- 2026-12-05 (AH-71 G-B11/G-B13, migrations 4176/4178): 49/31/43/32 → 53/33/46/34. Four new triggers on `register_records`: `b_reg_gecol_link_pr` (BEFORE INSERT OR UPDATE, the derived GECOL procurement link), `gecol_pr_links_new_version` (AFTER INSERT, the new-version copy), `b_gecol_approval_guard` (BEFORE UPDATE OF state, the named-requests gate at final approval) and `z_proc_gecol_ready_notify` (AFTER UPDATE OF state, the ready-notify). The 4179 migration adds no trigger. Merge order: #2939 raises the cap to 50/32/44/33 and #2985 to 52/33/46/34 — whichever merges first, the next one rebases these numbers.

The replay does not see triggers made by a loop with `format()` (the `custom_validate_<key>` family and the audit trigger); the database test allows for them.

## Real-server run (not scheduled yet)

Same as `docs/ops/load-test.md`, on the production-like host after the link work is merged: seed the 1000-site database, then run saves (insert and update of
data, and a state change) of the busiest registers from 100 users, and read the per-trigger time from `EXPLAIN (ANALYZE)` on the same host. Pass when the p95 of a
save is under 2 seconds and the trigger share is under the cap. The date is the owner's call; the run needs no code change.
