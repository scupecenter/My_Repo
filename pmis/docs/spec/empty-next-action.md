# Empty with next action (N-120)

- New shared block `EmptyNextAction` in `components/States` (built on `EmptyState`): a title, a hint and one or two step buttons. The first is the main step. A step that cannot run stays visible, off, with its reason as the hover hint.
- First use: a register with no records and no filters now offers "New record" and "Import rows from the template" (off with the existing reason when the register has no template). With filters on, the page still shows "No results" with Clear filters.
- No setting, no API, no migration.
- Tests: `components/EmptyNextAction.test.tsx`.
