# Conditional formatting in every table (R3-40)

A person's own formatting rules ("when this column meets this condition, colour the cell or the row") were only on the register screens. The shared small-table component (`StandardTable`: the tabs of the site page, Documents, Activity, Dispatch, Dismantle, Applicability, Master source and the warehouse tabs) now offers them too, in the same Layout panel and with the same rules editor.

- Off by default: a table has no rule until a person adds one. Rules are display only, kept per person and screen with the column preferences, and saved with a view. Nothing stored or checked changes, no right changes.
- The kind of a column (number, date, text) is read from its cell texts: all dates (YYYY-MM-DD), all numbers, else text. A column can set `kind` or `value` itself.
- Not covered yet in this PR: the Sites wide table, Daily Plan, Task grid, Approvals, My Work, Archive and the log tables (they do not use the shared component). See the PR body for the list.
