# Spec: critical path on the Gantt (web only, stacked on the Gantt dependencies PR)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Choices
- The model of the Gantt is a chain: each stage or gate waits for the one before it (finish to start). In a chain nothing has slack, so the critical path is every dated stage that is still open; a stage with an actual date cannot move the finish. This is stated in the screen, not hidden.
- Finish = date of the last dated stage. Baseline finish = the last baseline. Variance = finish minus baseline finish (calendar days).
- Added delay per critical stage = its slip (date minus baseline) minus the slip of the dated stage before it; the largest positive value names the driver.
- Computed in `lib/gantt.ts` (`criticalPath`) from the pipeline dates the site endpoint already returns. No API, no migration, no saved data, the Gantt stays read only.
- Screen: red edge on critical rows, a summary line with finish, variance and driver, tooltip, English and Arabic.

## GAP2-03: the critical path method (migration 8903, contract 0.15.8903)
- `apps/web/src/lib/cpm.ts`: a pure engine (tasks, durations, finish-to-start predecessors with lag, not-before day): forward pass, backward pass from a deadline, total float, free float, critical set (float at or below a limit), longest path, cycle report. Used for the site chain through `stageFloats` in `lib/gantt.ts` (duration = days since the stage before, at least the setting minimum).
- Setting: `ui.features` section `cpm` {enabled, show_float, near_days, deadline baseline|none, deadline_offset_days, min_duration_days}; validated on the server (422 `unknown_key`, `invalid`, `out_of_range` at `/sections/cpm/...`). Migration 8903 patches `ui_features_seed()` and `ui_features_validate()` in place. No table, no grant, no permission key.
- Screen: float chip on each open stage (critical, near, ok), a summary line, negative float counted. Display only.
- Not in this item: the engine can take real parallel predecessors, but the site data has only the chain, so a chain shows float only against a deadline.
- Tests: `lib/cpm.test.ts`, `lib/gantt.test.ts`, `components/SiteGantt.test.tsx`, `apps/api/test/ui-features.test.ts`.
