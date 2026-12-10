# Automation recipes (I-1) — plan

Date: 2026-12-05. Migration: 4240. Review: registers best-practice review §5.7 item 16 / §6.5 I-1.
Status: slice 1 built (this PR). Phase 2 items are listed at the end; nothing local.

## Decision

The review's largest end-user gap: every compared platform has a user-configurable
trigger → action builder; we had only DB triggers plus two propose-only mechanisms
(`link_triggers` 0629 and `register_link_fills` 0772), both shipped with zero rules and
neither writable from a builder. The builder is built on the existing machinery, not as
a parallel engine:

- The recipe table is the configuration (like `link_triggers`); the daily job gains one
  step (`automation_recipes_run()`, next to the `link_triggers` step) for scheduled
  recipes only.
- The synchronous path is one row trigger, `a_automation_recipes`, BEFORE INSERT OR
  UPDATE OF data, state. It fires early on purpose: the name sorts before
  `b_register_links` and `register_records_computed`, so a `set_field`/`assign` the
  recipe makes is still seen by the link check, the computed fields and the validation
  of the same save.
- Mutations apply only while the record is in `entry` or `in_review`. An approved
  record is never rewritten in place (whole-record versioning); the run is logged as
  `skipped` with reason `record_not_mutable` instead.
- A notification is never sent twice for the same recipe + record + action inside an
  hour (same dedup shape as the link-trigger proposals).
- Trigger budget: +1 trigger (total 50, insert 32, update 44, data_save 33), raised in
  the same PR with the reason in `docs/ops/trigger-load.md`. The function returns after
  one indexed lookup when no enabled recipe matches the register.

## Triggers (slice 1)

`record_created`, `record_updated`, `field_changed` (one field), `status_entered` (one
state), `scheduled` (every N hours 1..720, optional one-field filter eq/ne/empty/not_empty).

## Actions

Executed now: `assign` (ball in court), `set_field` (active, non-derived field;
number/date shape-checked at save), `notify` (entry holders, ball in court, or one user).
Validated and stored, executed in phase 2: `set_status` (must go through the state
machine, not a trigger write), `comment` (no record-comments table exists yet),
`create_task` (task creation has its own guards; a task_definition code is validated at
save), `create_record` (executes in the job runner only — a new entry-state record of
the configured register, same site/region, through the normal validation triggers),
`webhook` (must go through the outbound engine, 0860/5066, not a raw call from SQL).

## Doors

`automation_recipes_json` / `automation_recipe_save` (reason, audit, rev) /
`automation_recipe_preview` (dry run, writes nothing) / `automation_recipe_runs_json`.
System Admin only (`admin.settings`), same gate as the link triggers. API
`GET/POST/PUT /settings/automation-recipes`, `POST .../:id/preview`,
`GET .../:id/runs`. Page: Settings > Alerts > Recipes.

## Phase 2 (not in this PR)

1. `set_status` through the state machine (as the acting user, with the guards).
2. Record comments table + `comment` action.
3. `create_task` execution (task_definition + site applicability).
4. `webhook` via the outbound engine (destination + queue, same as 5066 chat).
5. Cron expressions for `scheduled` (today: every N hours).
6. Per-recipe "only when" conditions beyond the single-field filter.
