# SL-11: native selects to the one Chooser (Settings, batch 1)

- `components/ui/ChooserSelect.tsx`: the drop-in for a single-choice `<select>` (value, options, onChange(value)). A thin caller of Chooser (type-ahead, recents, keyboard, groups). Read-only render when `disabled`.
- Metric: `lib/selectMetric.test.ts`, `RAW_SELECT_BASELINE_SETTINGS`, counts `<select` in `pages/settings` and may only go down (the select twin of `RAW_TABLE_BASELINE`). 130 before this batch, 127 after.
- Batch 1: the three selects of the preventive maintenance schedules screen (register, unit, template field).
- Left: the other native selects in `pages/settings` (127), then the rest of the screens. Each batch: convert, fix the tests that use `selectOptions` on those test ids (a Chooser is a combobox: click, then click `<testid>-opt-<value>`), lower the baseline.
- No API, migration, permission or security change.
Assumptions: no SL-11 select spec text exists; the target is "data-driven native selects become Chooser" as the DS-4 and E14 handover notes say. Short fixed lists (2 to 4 choices) may stay native; that rule is not decided here.
