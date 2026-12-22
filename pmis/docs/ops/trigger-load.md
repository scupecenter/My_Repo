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

## Raises

- 9572 (ERP linkage, PMO-08 #3862): `integration_outbox_trg` (AFTER INSERT OR UPDATE OR DELETE, FOR EACH ROW on `register_records`) writes the
  outbox row for every register save, so the ERP links see it. Total 51 to 52, insert 32 to 33, update 44 to 45, data_save 33 to 34, delete 2 to 3 (on current main).
  The trigger returns early while the outbox switch is off, so a save with no ERP link pays one function call and no write.
Raised 2026-12-12 for #2101 (record links, migration 0922): `z_record_links_sync` (insert/update of data, state, is_current) and `z_record_links_gone` (delete) keep the derived record_links mirror in step with register_records; total 49 -> 51, insert 31 -> 32, update 43 -> 44, data_save 32 -> 33, delete 1 -> 2.
9628 raises `register_records.total` by 2 (to 53 with 0922), `insert` by 2 (to 34), `update` by 2 (to 46) and `data_save` by 2 (to 35) (`delete` stays 2 from 0922: the 9628 triggers do not fire on delete): the two new registers (Benefits Realization, Benefit Reviews) each need their own
row trigger (`b_benefits_realization_rules`, `b_benefit_reviews_rules`), one per register like every other register's rule trigger; both are BEFORE INSERT OR UPDATE OF data, state, so each counts for insert, update and data_save;
folding them into an existing trigger would mix two registers' rules in one function.
9925 and 9929 each add one more BEFORE INSERT OR UPDATE OF data, state trigger on register_records (`c_negative_benefits_rules`, `d_benefit_owner_after_closure_rules`), so the budget rises by 2 again: total 53 -> 55, insert 34 -> 36, update 46 -> 48, data_save 35 -> 37; delete stays 2.

4136 (Permit to Work, ISDP-06, #3030) adds two row triggers on `register_records`, both `WHEN (NEW.register_key = 'permit_to_work')` so other registers pay only the WHEN test: `b_ehs_ptw_guard` (BEFORE INSERT OR UPDATE, the separation/validity/checks guard) and `z_ehs_ptw_notify` (AFTER UPDATE, the central notifications). Folding them into an existing trigger would mix the PTW rules into another register's function, so the budget rises: total 56 -> 58, insert 37 -> 38, update 49 -> 51, data_save 38 -> 40; delete stays 3.

12415/9994 (Site Hub automation generation, #1156) adds two row triggers on `register_records`: `site_hub_source_identity_guard` (BEFORE UPDATE OF entity_id, register_key, version_no, version only, so a data save never runs it) keeps the identity the automation dedupe key is built from immutable, and `zz_site_hub_source_event` (AFTER INSERT OR UPDATE OF data, custom) emits the one register created/updated event through the one automation intake, recording an emit/consumer failure in the outbox for one retry instead of losing it. Folding the emit into an existing trigger would mix the automation intake and its failure recording into another owner's function (the ERP outbox, the link sync), so the budget rises: total 58 -> 60, insert 38 -> 39, update 51 -> 53, data_save 40 -> 41; delete stays 3.

1673 (LH-11 link guards, #1769) adds one row trigger on `register_records`: `a0_register_links_guard` (BEFORE INSERT OR UPDATE OF data, state) refuses a link field holding the record itself, the same record twice, or a loop when those switches are on; it runs before the field validation triggers so the guard answer is the one reported. Folding it into an existing trigger would mix the link-type switches into another owner's function, so the budget rises: total 60 -> 61, insert 39 -> 40, update 53 -> 54, data_save 41 -> 42; delete stays 3.

The replay does not see triggers made by a loop with `format()` (the `custom_validate_<key>` family and the audit trigger); the database test allows for them.

## Real-server run (not scheduled yet)

Same as `docs/ops/load-test.md`, on the production-like host after the link work is merged: seed the 1000-site database, then run saves (insert and update of
data, and a state change) of the busiest registers from 100 users, and read the per-trigger time from `EXPLAIN (ANALYZE)` on the same host. Pass when the p95 of a
save is under 2 seconds and the trigger share is under the cap. The date is the owner's call; the run needs no code change.
