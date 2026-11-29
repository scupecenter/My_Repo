# Site timeline: dependency connectors and baseline ghost bars (V-4)

Migration 0942 (db/sql/942_gantt_view_options.sql), contract 0.15.942. Additive. No table, no endpoint, no permission change.

- **Already on main** (kept): the read-only stage timeline with baseline, planned and actual markers, the dependency between a stage and the one before it, order conflicts and a today line.
- **New**: an elbow connector from the date of the stage a row waits for down to the row, and a ghost bar from the baseline date to the current date (actual, else planned), tinted late when after the baseline and early when before, with the number of days in its tooltip.
- **Settings**: `ui.features` section `gantt` {deps, ghost, critical}, both on by default, in Settings > Screens > Interface (System Admin or all-regions settings delegate, reason, audited). Migration 0942 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.
- **Read only**: no drag and no date edit. A date changes only through the existing actions.
- **Tests**: web `SiteGantt.test.tsx`, `ganttOptions.test.tsx`, Playwright `e2e/gantt-options.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built**: critical path (UX-8, after the blocks/blocked-by link types), the same timeline on other screens (V-5).
- **Critical path (UX-8)**: with `critical` on (default off) the timeline marks the chain of dated stages on the existing stage dependency (bold stage names, a thicker connector, a line with the length in days and the longest wait). The dependency today is one chain (each stage waits for the one before it), so the path is that whole chain; it will follow the longest chain when link types exist. No link types are built here.
