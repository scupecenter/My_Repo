# TA-8 follow-up: the table default rules are edited in Settings (2026-12-01)

Source: user decision of 29 Nov 2026, round 3, decision 40 of 40: the rules are set from Settings and apply to every table with the same mechanism. Stacked on the layer 2 change (`spec/ta8-settings-default`), which stores a shared default per table (`ui.features`, section `table_format`) and lets an administrator set it from the Layout panel of a table.

## What is missing
A Settings > Screens > Tables editor where an administrator adds, orders and removes the default rules of any table. The editor must offer the columns of the chosen table and the condition kinds each column allows. Today only a table that is on screen knows its columns (`useTablePrefs(screen, defs)` in `TableKit`).

## Facts about the tables (from the code)
- Every table-kit table calls `useTablePrefs(screen, defs)`. About 40 screen keys are in use. Several keys are built at run time (`register-<key>`, `sites-menu-<key>`, `sites-wide-<key>`, `library-archive-set`, `daily-plan-<tab>`), and a register's columns come from its field definitions, which an administrator can change.
- A static list of tables and columns in a new file would copy the column definitions of every table and go stale as soon as a column or a custom field changes.

## Design (proposal; one decision for the owner)
1. A column catalogue kept by the table kit itself, so nothing is written twice. `useTablePrefs` already receives each table's `defs`. It also records, for its screen key, the table's label (the page title the table passes, or the screen key), and each column's id, label and kind (the kind the formatting editor already uses). The record is kept in one catalogue file per signed-in administrator in this browser, updated whenever a table is shown.
2. The Settings editor lists the tables in the catalogue and, for the chosen one, reuses `FormatRulesEditor` with the recorded columns. Saving goes through the existing PUT of `ui.features` (reason, If-Match, audit), the same as the Layout panel button.
3. A table that has not been opened yet in this browser is not in the list. The editor says so ("Open the table once to add it here") and links to nothing else. The Layout panel button of layer 2 stays and covers that case.
4. Registers: the register field definitions are already an API (`GET /registers/{key}/fields` or the register definition the register page reads). The editor lists every register by its key and reads the columns from that API, so register tables do not depend on being opened. Other tables rely on point 1.
5. No server change, no migration, no new endpoint. The shape of a rule and the limit of 20 stay as in layer 2.

## Alternative (not proposed)
A shared module that each table imports its column definitions from, and that the editor imports too. It removes the "open it once" limit, but it moves the column definitions of about 40 tables into one place and is a refactor of every table, which the rule "each screen keeps its output exactly" makes risky. It can follow table by table later.

## Rights
Display only. The editor is shown with the same guard as the other Settings > Screens pages (`canEditDisplayDefaults`). No permission, role, grant or default of access changes. A rule on a column the reader may not see is ignored by the table, as before.

## Tests
- Web: opening a table records it in the catalogue (columns and kinds); the Settings editor lists it, adds a rule on one of its columns, saves with a reason, and the table then shows the default colour; removing the rule clears it.
- Web: a table not yet opened is absent from the list and the note is shown; a register is listed from its field definitions.
- Existing layer 1 and layer 2 tests stay green.

## Rollout
Web only. Nothing changes for a table until an administrator saves a default.

## Follow-up

After FR-12 (the table-kit conversion) lands, move the column lists of the remaining screens (sites-menu tables, warehouse tables, site-documents, site-activity, site-dispatch, site-dismantle, site-scope-tasks, site-master-sources) to module level and register them statically. Until then they are listed after they have been opened once in the browser.
