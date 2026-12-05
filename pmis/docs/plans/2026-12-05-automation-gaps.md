# I-1 automation gaps (4280): the missing triggers, conditions, actions and views

Date: 2026-12-05. Spec: `pmis/docs/specs/i1-automation-builder.md` (#3070, stays open until the gaps are built). First slice: #3061 (migration 4240, `automation_recipes`). This slice: migration 4280, contract 0.15.4280, branch `feat/i1-gaps-engine`. **Stacked on #3061**: the migration raises if `automation_recipes` is missing, so CI goes green only after 4240 is on main; merge this PR after #3061. The seeds and the web UI of these gaps are the next PR (migration 4281, `feat/i1-gaps-seeds-ui`).

## The gaps, and where they land

| #3070 gap | Built here (4280) | Next PR (4281) |
|---|---|---|
| 1. Missing triggers: a date field reaching before/after n days; a record idle n business days; a missing weekly status | `date_reached`, `record_idle`, `weekly_status_missing` in `automation_recipes_run()` (the daily job; no new row trigger, no trigger-budget change) | — |
| 2. Conditions: saved-view filter rules on event triggers too, not just eq/ne on one field in scheduled recipes | `trigger_conditions` (the saved-view filter tree: and/or, depth ≤ 2, caps 20/10/50; built-ins state, record_type, region, register + any register field) validated by `automation_condition_check`, evaluated by `automation_condition_matches` on every trigger kind | — |
| 3. Missing actions: suggest copying a field to a linked record; PM draft action; audience by Matrix role or group; EN/AR templates with placeholders for alert_rules | `propose_link_copy` (writes `link_trigger_proposals`, never the target record), `create_pm_draft` (job only), notify targets `system_admin` / `{matrix_role}` / `{group}` / `{user_id}`, `title_en/title_ar/body_en/body_ar` + `email` on notify with placeholders `{{record}} {{register}} {{state}} {{field}} {{value}} {{region}} {{days}} {{week}}` | — |
| 3b. Comment action | `comment` writes the existing `comments` table (`entity_type='register_record'`, author = the recipe creator) — the 4240 plan doc's "no record-comments table exists" is wrong | — |
| 4. G-C10: seeded OFF starter rules | Engine only: the seeds are data, not engine | OFF recipes (late-approval 5 business days, idle 10 business days, GECOL date-copy suggestion) + OFF `link_triggers` row |
| 5. One Settings list, per-register Automations tab, template library | `automation_overview_json()` (recipes + alert rules + link triggers), `automation_record_json()` + `GET /registers/:key/records/:id/automations`, `RECIPE_TEMPLATES` (6 ready-made recipes served by `GET /settings/automation-recipes`) | Web: unified list in AutomationCentre, Automations tab in RegisterDrawer, template picker in AutomationRecipes |

## Design (binding)

- Suggest-only by default, never write to approved records: `set_field` + `assign` only on entry/in_review (approved skipped, logged `record_not_mutable`); `propose_link_copy` proposes, it never writes the target; `create_pm_draft` creates a new entry draft and moves the schedule's `next_due` on. Editors are System Admin; email is opt-in (see below).
- `record_idle` counts **business days** (`cal_workdays_between(updated_at::date, cal_today()) >= n`, Fri+Sat weekend), unlike the alert-rules `record_idle` which counts calendar days.
- `weekly_status_missing` notifies per region with no status update for the week (week starts Sunday), once per recipe per day per region, notify actions only.
- Email opt-in: `email=false` (default) writes kind `automation` (in-app only); `email=true` writes kind `automation_mail`, added to `mail_kind_catalogue()` (1070 pattern) and mailed only when an admin lists `automation_mail` in `mail.notification_kinds`. Dedup covers both kinds.
- `date_reached` needs an active, non-derived date field; `days` 0..3650; `direction` before/after (`cal_today() = date ∓ days`). `record_idle` needs `days` 1..3650 and an optional state. `weekly_status_missing` takes no field/state/days and only notify actions.
- `propose_link_copy` needs an existing `link_triggers` row on the recipe's register (one proposal per link trigger at most); the source record must be approved; dedup by the proposals table. `create_pm_draft` needs an existing `pm.schedules` id on the recipe's register (one draft per schedule at most); a failed draft is logged `failed` and never stops the runner.
- Runs are journalled in `automation_runs` (date/idle: once per recipe per record per day; weekly: once per recipe per region per day; scheduled: once per interval). The dry run writes nothing.

## What changes

- `pmis/db/sql/4280_automation_gaps.sql` + Prisma mirror `pmis/apps/api/prisma/migrations/4280_automation_gaps/migration.sql` (byte-identical): new columns `trigger_days`, `trigger_direction`, `trigger_conditions`; `trigger_event` CHECK extended to 8 kinds; the condition compiler/validator/evaluator; full replacement of `automation_recipe_check`, `automation_recipe_matches`, `automation_recipes_json`, `automation_recipe_save`, `automation_recipe_preview`, `automation_apply_actions`, `automation_recipe_fire`, `automation_recipes_run`; new `automation_render_notify`, `automation_notify_targets` (new signature), `automation_record_json`, `automation_overview_json`; `automation_mail` in the mail catalogue; definer/app grants. Precondition: raises if `automation_recipes` (4240) is missing.
- `pmis/apps/api/src/settings/automation-recipes.service.ts`: trigger enum to 8 kinds; `trigger_days` / `trigger_direction` / `trigger_conditions` in the schema; `RECIPE_TEMPLATES` (6); `overview()`; `pmis/apps/api/src/settings/automation-recipes.controller.ts`: `GET /settings/automations/overview`.
- `pmis/apps/api/src/registers/registers.service.ts` (+ `+automations()` via `rowFor`) and `registers.controller.ts` (`GET :key/records/:id/automations`): the per-record tab. Whoever can read the record can read it.
- `pmis/apps/api/test/automation-recipes-gaps.test.ts`: validation refusals; date_reached once a day; record_idle on business days; conditions gating an event trigger; comment writing the comments table; notify to a Matrix role and a group; propose_link_copy from the runner (GECOL `request_date` → Procurement `pr_date`); create_pm_draft from a schedule; weekly_status_missing once per region per day; tab + overview endpoints.
- `pmis/docs/changelog-fragments/2026-12-05-automation-gaps-4280.md`; HANDOVER entry.

## Remaining (not this PR)

- 4281 (seeds + web UI, see the table above). The HLC date-copy seed is **blocked**: no declared `hlc → procurement` `register_links` row exists, and declaring one is a behaviour change (picker, related panel, orphan report) that needs a decision — it is not declared here.
- `set_status`, `create_task`, `webhook` stay validated-and-stored (phase 2 of the 4240 plan); they are not in the auditor's gap list.
