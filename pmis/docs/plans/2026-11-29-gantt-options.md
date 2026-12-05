# Site timeline: dependency connectors and baseline ghost bars (V-4)

Migration 0942 (db/sql/942_gantt_view_options.sql), contract 0.15.942. Additive. No table, no endpoint, no permission change.

- **Already on main** (kept): the read-only stage timeline with baseline, planned and actual markers, the dependency between a stage and the one before it, order conflicts and a today line.
- **New**: an elbow connector from the date of the stage a row waits for down to the row, and a ghost bar from the baseline date to the current date (actual, else planned), tinted late when after the baseline and early when before, with the number of days in its tooltip.
- **Settings**: `ui.features` section `gantt` {deps, ghost, critical}, all on by default, in Settings > Screens > Interface (System Admin or all-regions settings delegate, reason, audited). Migration 0942 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.
- **Read only**: no drag and no date edit. A date changes only through the existing actions.
- **Tests**: web `SiteGantt.test.tsx`, `ganttOptions.test.tsx`, Playwright `e2e/gantt-options.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built**: link types (blocks / blocked by), the same timeline on other screens (V-5).
- **Critical path (UX-8)**: the path itself is the one already on main (#588, finish-date chain, driver stage). This PR only adds the switch `critical` (default on, as main shows it today) so it can be turned off in Settings, and it thickens the connector of critical rows. No second algorithm.
- **Saved baseline (V-4)**: the site timeline can compare against a saved plan, which is a frozen plan of 0621 (no new table, no new key). New read function `plan_freeze_site_dates(freeze, site)` and `GET /plan-freezes/{freeze_id}/sites/{site_id}` (view on the dashboard module, regions limited), in migration 0942. Web: picker on the timeline, choice in the link (`gb`). The picker is hidden for a user who cannot list saved plans.
- **Rollout (applies / does not apply)**: Applies: site timeline (all), cross-site Site Master timeline and register timeline layout (order links between the chosen date columns, red on conflict, count chip, same `deps` switch). Does not apply: network layout (already draws its own red arrows), ghost bars and saved baseline on the Master and register timelines (no baseline per row), screens with no dated chain. Link types (blocks / blocked by) are not part of this PR; the spec of V-4 asks for connectors and a baseline, both are built.
