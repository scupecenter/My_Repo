# TA-8: conditional formatting in all tables (2026-12-01)

Source: user decision of 29 Nov 2026, round 3, decision 40 of 40: colouring rules for cells and rows (for example late in red, near the due date in yellow), applied to every table with the same mechanism.

## Starting point
Migration 0670 and `lib/condFormat.ts` with `FormatRulesEditor` give each register list a person's own rules. The branch `build/r3-40-cond-format-all` (#1188) extends layer 1 to the shared small tables (`StandardTable`, the log tables, the Task grid, My work, the Archive, the Daily Plan and the Sites tables) through `useFormatRules`. This change is stacked on that branch and adds only the missing part: layer 2, the shared default in Settings. It builds no second mechanism.

## What layer 1 does (in #1188)
Conditions, colours (the existing status tones), first-match-wins, the 20-rule limit and the tooltip naming the rule, in the same Layout panel and with the same rules editor, kept with the column preferences and saved views.

## Two layers (user decision of 29 Nov 2026: the rules are set from Settings)
1. Per-person rules: a person's own rules in the Layout panel of each table, as 0670 already does for register lists, now in every table-kit table.
2. Shared default per table: Settings > Screens > Tables lists them; an administrator sets a table's default from the Layout panel of that table, where its columns are known (Settings has no catalogue of table columns). An administrator keeps one list of default rules per table (same condition model, colours and 20-rule limit as a person's list). It is a new section `table_format` of the existing `ui.features` setting, so it uses the existing pattern: PUT with a reason and If-Match, an audit entry with before and after, in-place patch of `ui_features_seed()` and `ui_features_validate()` (one additive migration in the 1000-1019 range). No new table, no new endpoint, no new right: whoever may save `ui.features` today may save it, nothing wider. Every signed-in user reads it, as the other sections.
- Resolution: the table applies the person's own list when the person has one; otherwise it applies the shared default for that table. A person can clear their own list to go back to the default. The tooltip names the rule and says whether it is the table default or the person's own.
- The default list only ever colours. A default rule on a column the reader may not see is ignored by the screen, as in layer 1.

## Rights
Display only. A rule never changes what a person may see: a rule on a column the reader may not see is ignored (and stripped from shared views by `sv_strip`, migration 0670). No permission, role, grant or default change.

## Excluded
- Conditions across two columns, formulas, rules that change values or block actions.
- Tables not built on the table kit (they adopt it when the table consolidation reaches them).

## Tests
- API: the `table_format` section validates (unknown table, bad condition, over 20 rules), saves with a reason and If-Match, and is audited.
- Web: the person's rules override the default; clearing them returns to the default; the Settings screen edits the default list.
- Web: each table kind applies a rule to a cell and to a row, shows the tooltip, ignores a rule on a hidden column, keeps first-match-wins and the 20-rule limit.
- Existing register formatting tests stay green.

## Rollout
Additive. Layer 1 is web only; layer 2 adds one migration (ui.features section) and its settings screen. Table kind by table kind.
