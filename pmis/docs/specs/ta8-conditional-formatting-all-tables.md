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

## Open question for the owner
The decision says the rules are set from Settings. Today they are a person's own display rules in the Layout panel. A shared default set per table, managed in Settings > Screens, would be a new setting. It is not built here until it is approved as a design decision.

## Rights
Display only. A rule never changes what a person may see: a rule on a column the reader may not see is ignored (and stripped from shared views by `sv_strip`, migration 0670). No permission, role, grant or default change.

## Excluded
- Conditions across two columns, formulas, rules that change values or block actions.
- Tables not built on the table kit (they adopt it when the table consolidation reaches them).

## Tests
- Web: each table kind applies a rule to a cell and to a row, shows the tooltip, ignores a rule on a hidden column, keeps first-match-wins and the 20-rule limit.
- Existing register formatting tests stay green.

## Rollout
Additive and web only, table kind by table kind.
