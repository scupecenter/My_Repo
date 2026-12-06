# SL-11: native selects to the one Chooser (Settings, batch 1)

- `components/ui/ChooserSelect.tsx`: the drop-in for a single-choice `<select>` (value, options, onChange(value)). A thin caller of Chooser (type-ahead, recents, keyboard, groups). Read-only render when `disabled`.
- Metric: `lib/selectMetric.test.ts`, `RAW_SELECT_BASELINE_SETTINGS`, counts `<select` in `pages/settings` and may only go down (the select twin of `RAW_TABLE_BASELINE`). 130 before this batch, 127 after.
- Batch 1: the three selects of the preventive maintenance schedules screen (register, unit, template field).
- Left: the other native selects in `pages/settings` (127), then the rest of the screens. Each batch: convert, fix the tests that use `selectOptions` on those test ids (a Chooser is a combobox: click, then click `<testid>-opt-<value>`), lower the baseline.
- No API, migration, permission or security change.
Assumptions: no SL-11 select spec text exists; the target is "data-driven native selects become Chooser" as the DS-4 and E14 handover notes say. Short fixed lists (2 to 4 choices) may stay native; that rule is not decided here.

## Batch 2 (components, 10 selects)
- `RAW_SELECT_BASELINE_COMPONENTS` (90 before, 80 after) and `RAW_SELECT_BASELINE_PAGES` (75, not started) added to `lib/selectMetric.test.ts`. The tests that used `selectOptions` use `test/chooser.ts` `pickChoice(testid, value, scope?)`.
- Converted: DashboardShare (days), SitesBulkEdit (field, value), CompanyOnboarding (status), EntityLocks (column), RecordTemplateBar (start from, grouped), DelayPeriods (external party in the decision box), SiteIdentity (region), AdminTaskOverride (date field), BatchReview (sort).
- Left native on purpose: WideTable (inline cell editor commits on blur and key handling), SiteTaskField and SiteGateField (id, aria-invalid and form label binding that ChooserSelect does not carry), DelayPeriods `delayp-party` (native `required` validation).

## Batch 3 (components, 10 selects, stacked on batch 2)
- Baseline `RAW_SELECT_BASELINE_COMPONENTS` 80 to 70. `test/chooser.ts` gains `pickChoiceByName` and `pickChoiceAt`. A chooser lists its options only when opened, so a test that read options of a closed select opens it first.
- Converted: AssignDialog (role, level, team, profile), InviteDialog (role, level, team, profile, department), SiteSnags (raise severity).
- Left native: SiteSnags raise type and scope, shot type (next batch).

## Batch 4 (components, 10 selects, stacked on batch 3)
- Baseline `RAW_SELECT_BASELINE_COMPONENTS` 70 to 60. `pickChoiceAt` and `pickChoiceByName` now read only the options of that chooser's own list (`<testid>-panel`), because other native options on the page also have the role option.
- Converted: AccessGuide (person, module, region), LogFilters (via, region, entity), SiteAdminEdit (region, scenario, custom yes/no), SiteSnags raise type.
- Left native on purpose: P4cPanels (7 link pickers with `id`, `aria-invalid` and a form label binding), SavedViews (views-select with option groups, folder, recent), SiteTaskField, SiteGateField, WideTable.

## Batch 5 (pages, Register.tsx, stacked on batch 4)
- Baseline `RAW_SELECT_BASELINE_PAGES` 75 to 65. `test/chooser.ts` gains `listChoices` (the option values a chooser offers) and `chosenLabel` (the label it shows).
- Converted: the column lock dialog, the chart (axis, measure, drawing), the pivot (rows, columns, measure), the calendar date field, the board (grouping, swimlanes). Behavior and URL params unchanged.
- Pages still native (65): Warehouse 7, Profile 6, StatusUpdates 4, Templates 3, Reconciliation 3, WarehouseLogistics 3 and the rest with 1 or 2 each.
