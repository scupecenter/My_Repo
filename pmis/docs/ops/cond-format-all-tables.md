# Conditional formatting in every table (R3-40)

A person's own formatting rules ("when this column meets this condition, colour the cell or the row") were only on the register screens. The shared small-table component (`StandardTable`: the tabs of the site page, Documents, Activity, Dispatch, Dismantle, Applicability, Master source and the warehouse tabs) now offers them too, in the same Layout panel and with the same rules editor.

- Off by default: a table has no rule until a person adds one. Rules are display only, kept per person and screen with the column preferences, and saved with a view. Nothing stored or checked changes, no right changes.
- The kind of a column (number, date, text) is read from its cell texts: all dates (YYYY-MM-DD), all numbers, else text. A column can set `kind` or `value` itself.
- Also covered, through the shared `useFormatRules` hook: the Audit, Field changes and System logs, the Task grid, My work, the Archive, the Daily Plan and the three Sites tables (list, stream and wide).
- Not covered, and why: Approvals, the site task timeline and the snag list show cards or a fixed layout with no column preferences, so a rule has no column to bind to. The Security alerts and Mail delivery tables are plain tables with no column preferences store.
