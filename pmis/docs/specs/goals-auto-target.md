# Goals: the target number is fully automatic (DAY1-44, 0.15.1990, migration 1990)

Approved 2026-11-27 20:28 (WhatsApp): the dashboard target number is never typed; it is computed. An exceptional manual override stays possible, is
locked by default and is enabled in Settings with a written reason. Builds on 0251 (goals with automatic progress, PR #272) and 0524 (the target
policy `dashboard.target_policy.manual_override`, off by default, reason and audit, PR #465).

## Behaviour

- The target of a goal is the number of sites in its scope: active, not cancelled, in the region of the goal (or in all regions). It is counted as
  the caller in `goals_progress()`, so row-level security limits the figure exactly as it limits the progress count.
- A typed `target` on a goal is the exceptional manual override. It is the target in force only while Settings > Dashboard target policy has
  `manual_override` on; while off, the typed number stays stored but unused, and the answer says so (`target_source`).
- `GoalProgress` gains `derived_target` (always the automatic figure) and `target_source` (`derived` | `manual`); `target` is the one in force.
  A goal whose scope holds no site answers `percent` null and the new status `no_sites`.
- Saving goals accepts an empty target (null = automatic); a typed one is still checked (a whole number from 1 to 100000).

## Why this shape

- No new table, key, endpoint, grant or permission. Both changed functions (`goals_progress`, `admin_save_goals`) have exactly one definition
  (0251) and no later patch, so a whole redefinition loses nothing and CREATE OR REPLACE keeps the owner and the grants.
- The lock reuses the existing target policy door instead of a second switch: one place in Settings, one audited reason.

## Screens

- Settings > Screens > Goals: the target field may stay empty (placeholder "Auto" / "تلقائي") with a hover hint explaining the override rule.
- Dashboard card Goals: the target number carries a hover hint naming its source (automatic / manual override); the `no_sites` status has its
  own label in English and Arabic.
