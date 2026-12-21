## 2026-12-05: Filter query language (FT-31)
**Added**
- In the filter editor (AND/OR) a "Query" box: write the filter as a text line such as `Status is Open AND (Site code contains RY OR Amount >= 100)` then "Apply query", and it converts into the same filter tree. The "Write the current filter as text" button shows the existing filter as text.
- Operators: = != < <= > >= and is, is not, contains, in (a, b), between a and b, in last N days, empty and not empty, and the dates today and today+7. Parentheses up to two levels as in the editor.
- An error is reported with a message (Arabic/English) with its position. Saving is through the current saved filters (the same tree), and the server validates fields and values as before. No migration, no new route and no table.
