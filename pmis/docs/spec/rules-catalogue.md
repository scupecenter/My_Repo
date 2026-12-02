# Rules registry (U-12 step 1)

Read only. One list of every rule that runs by itself, and one Settings screen that opens each rule in its own editor. Migration 3950, contract 0.15.3950.

## Problem
Rules live in twelve stores, each with its own screen. Nobody can answer "what runs automatically, and when did it last fire or change" without opening each screen.

## What exists already (not rebuilt, not moved)
`alert_rules` (fires in `alert_rule_fires`), `link_triggers` (proposals in `link_trigger_proposals`), `register_link_fills`, `register_task_sources`, `scenario_task_rules`, `template_task_rules`, `contractor_rules`, `warehouse_item_need_rules`, `scope_flags`, `phase_gate_rules`, the notification policy (setting `notifications.policy`), `company_score_config`. Each keeps its editor, its audit and its dry run.

## Added
- Database functions, SECURITY DEFINER, owner `pmis_definer`, System Admin or `admin.settings` (checked by `calc_require_admin`), execute granted to the app role only:
  - `rules_catalogue(kind, q, limit, offset)`: one row per rule: kind, ref, rule_key, titles, scope, enabled, last fire, last edit, who edited, editor page, whether a fire log exists, total.
  - `rules_catalogue_kinds()`: one row per store with totals.
  - `rules_fire_log(kind, ref, limit)`: the recent fires of one alert rule (one row per period and target) or link trigger (one row per proposal), same shape for both.
  - `rules_all()`: internal; not executable by the app role.
- Routes: `GET /settings/rules-catalogue`, `GET /settings/rules-catalogue/kinds`, `GET /settings/rules-catalogue/{kind}/{id}/fires`.
- Screen: Settings, Alerts, Rules registry (administrators only). Filter by kind, search, open the editor, see recent fires.

## Not added
No table, no role, no permission key, no setting key, no write path. The data reset needs no change. The shared dry-run and fire-log shape of step 2 is not part of this change.

## Limits
Stores without a timestamp (link fills, task sources, phase gates, item need rules, template task rules) show no last edit. Stores without an editor page (template task rules, item need rules) show "No editor page yet" and no link. Task sources and link fills open the Registers columns screen where they are edited.

## Checks
API DB test `rules-catalogue.test.ts`; web test `RulesRegistry.test.tsx`; the route list in `mocks/realApi.ts` and `localSignIn.test.tsx`.
