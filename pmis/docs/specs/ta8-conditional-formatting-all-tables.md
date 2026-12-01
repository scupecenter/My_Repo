# TA-8: conditional formatting in all tables (2026-12-01)

Source: user decision of 29 Nov 2026, round 3, decision 40 of 40: colouring rules for cells and rows (for example late in red, near the due date in yellow), applied to every table with the same mechanism.

## Starting point
Migration 0670 and `lib/condFormat.ts` with `FormatRulesEditor` already give each register list a person's own rules (columns of the Layout panel, saved with the column preferences and with a saved view). The 2026-11-28 plan lists other tables as excluded and says they can adopt `FormatRulesEditor` and `lib/condFormat` later. This item is that adoption.

## What it does
- Every table that uses the table kit (`TableKit` / standard table / wide table) offers the same Formatting section in its Layout panel and applies the rules with the same function, so one mechanism colours every table.
- Conditions, colours (the existing status tones), first-match-wins, the 20-rule limit and the tooltip naming the rule are unchanged.
- Tables without a generic field list (Site Master, tasks, approvals) get a column list from their own column definitions (`kind` per column: number, date, text, list, yes/no). Rules on built-in columns become possible there.
- Rules are kept with the existing per-table column preferences. Saved views keep carrying `columns.rules` where views exist.

## Reuse
`FormatRulesEditor`, `condFormat`, `TableKit` prefs. No new setting, endpoint, table or migration for this part.

## Two layers (user decision of 29 Nov 2026: the rules are set from Settings)
1. Per-person rules: a person's own rules in the Layout panel of each table, as 0670 already does for register lists, now in every table-kit table.
2. Shared default per table: Settings > Screens > Table formatting. An administrator keeps one list of default rules per table (same condition model, colours and 20-rule limit as a person's list). It is a new section `table_format` of the existing `ui.features` setting, so it uses the existing pattern: PUT with a reason and If-Match, an audit entry with before and after, in-place patch of `ui_features_seed()` and `ui_features_validate()` (one additive migration in the 1000-1019 range). No new table, no new endpoint, no new right: whoever may save `ui.features` today may save it, nothing wider. Every signed-in user reads it, as the other sections.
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
