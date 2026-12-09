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

## Load run (many users saving at the same time)

```
cd apps/api
LOAD_TEST=1 LOAD_OUT=/tmp/save-load.md npm run test:load:saves
```

`apps/api/test/load-register-save.test.ts` is off in the normal suite. Each virtual user (default 100, spread over 7 teams, one per region) creates a Procurement
record, changes its data and submits it (a state change), with a think time between records. It prints p50, p95, p99 and the maximum per kind of save, counts failed
saves, then reads the time of every trigger of one more data save on the loaded table with `EXPLAIN (ANALYZE)`.
It fails when a save fails, when the p95 of all saves is 2 seconds or more, or when the trigger time of the probe save is over `max_save_trigger_ms` of `docs/ops/trigger-budget.json`.

| Knob | Default | Meaning |
|---|---|---|
| `LOAD_USERS` | 100 | users at the same time |
| `LOAD_ROUNDS` | 5 | records per user (three saves each) |
| `LOAD_THINK_MS` | 2000 | average pause between two records of one user; 0 is a stress run |
| `LOAD_TEAMS` | 7 | teams (entry, review, approve holders and a site) the users share |
| `LOAD_OUT` | none | file for the result table |

Users and the API share one process here, so the numbers are a floor, the same limit as `docs/ops/load-test.md`.

## Real-server run

Run the same test on the production-like host after the link work is merged, against a restored copy of the data (the run writes records), with the 1000-site
database from `docs/ops/load-test.md`. Pass when the p95 of a save is under 2 seconds and the trigger share is under the cap. Keep the printed table with the release
notes. The result of a run is recorded here when it is made.
