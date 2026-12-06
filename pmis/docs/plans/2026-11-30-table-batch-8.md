# Table standard, batch 8: SLA tasks (Settings > SLA)

Rebuilt after a sandbox reset removed the first local copy. Stacked on the cards-screens PR so the `sla-tasks` card key is in place.

## Covered
- `settings/SlaTasksPanel.tsx`: the "Tasks and their SLA" table moves to StandardTable (screen `sla-tasks`, test id `sla-tasks-table`, wrapper `sla-tasks-rows` kept). Row ids `sla-task-<code>` with `data-mode` and `data-draft` kept, action buttons and test ids kept.
- Phone card: title = task, status chip, lines = stage and where. The `sla-tasks` key is already in CARD_SCREENS (cards-screens PR); `cardScreens.test.ts` passes.
- Gains: column layout, pinning, search, group/sort menu, CSV export of the visible columns.

## Stays
The status filter above the table is a fixed five-item list and stays a native select.

## Tests
`slaTasks.test.tsx` (unchanged assertions, 2 tests) and `cardScreens.test.ts` pass.
