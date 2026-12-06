# Select to Chooser, part 10: filter builder, column dialog, format rules

Stacked on part 9.

## Covered
- FilterBuilder: the field select of every condition (`<id>-field`). 1.
- ColumnDialog: section, existing list, formula A, formula B. 4.
- FormatRulesEditor: column and value (when the column has options). 2.

## Stays native
- FilterBuilder operator, kind, boolean and multi-value selects, and ColumnDialog type and formula operator: fixed short lists or multi-select.
- FormatRulesEditor operator and scope: fixed short lists.

## Tests
filterBuilder and unifiedFilterDashboard tests use `pickChooser`.
