# Spec: New site on the sites board

- The Sites page shows `New site` (test id `sites-board-new`) above the board, only when the caller may create sites (the same condition as the header button). It links to `/sites/new`, the existing creation page with its own rights.
- No add-card in board columns: a column is a milestone and a card is a site, which moves only through its tasks. The tasks board has no add-card: tasks come from the site workflow.
- No API, migration, setting, table or permission change. Presentation only.
- Tests: kanbanBoards.test.tsx (shown with the create right, hidden without it, no board-add controls).
