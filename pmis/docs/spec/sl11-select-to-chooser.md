# SL-11: native selects to the one Chooser (Settings, batch 1)

- `components/ui/ChooserSelect.tsx`: the drop-in for a single-choice `<select>` (value, options, onChange(value)). A thin caller of Chooser (type-ahead, recents, keyboard, groups). Read-only render when `disabled`.
- Metric: `lib/selectMetric.test.ts`, `RAW_SELECT_BASELINE_SETTINGS`, counts `<select` in `pages/settings` and may only go down (the select twin of `RAW_TABLE_BASELINE`). 130 before this batch, 127 after.
- Batch 1: the three selects of the preventive maintenance schedules screen (register, unit, template field).
- Batch 2 (this PR, stacked on batch 1): goals (3), duplicate rows (2), issue to task map (2), mail policy (2), daily plan settings (2), 127 to 116. dailyPlan.test.tsx updated to click the chooser. Left: 116 in pages/settings, then the rest of the app (another builder owns pages/registers and components).
- Batch 3 (stacked on batch 2): export schedules (2), who approves simulator (3), staff visibility (3), baseline 108. matrixSimulate and exportSchedules tests click the chooser.
- No API, migration, permission or security change.
Assumptions: no SL-11 select spec text exists; the target is "data-driven native selects become Chooser" as the DS-4 and E14 handover notes say. Short fixed lists (2 to 4 choices) may stay native; that rule is not decided here.
