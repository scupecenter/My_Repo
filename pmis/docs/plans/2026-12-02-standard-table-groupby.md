# StandardTable pinned group and dynamic columns

Covered: a new optional `groupBy` prop on StandardTable. A screen that passes it is always grouped by that column: the group chooser is hidden and the person's saved group choice for the screen is ignored. Group headers keep their count chips and numeric sums, and folding still works. Also covered: a render test proving a column derived from the loaded data appears on rerender and that a saved column preference naming a column the screen no longer has is ignored (reconcile drops unknown ids, as before).

Excluded: no screen switches to the prop here. The screens that need it (dashboard PS table pinned to its activity group, Notifications matrix and Data Quality findings with data-derived columns) convert in their own table batches.

No API, contract, migration or permission change. Rows, search, export and the card layout are unchanged for every existing caller (the prop defaults to today's behavior).
