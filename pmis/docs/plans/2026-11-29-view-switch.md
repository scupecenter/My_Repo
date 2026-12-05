# View switch and shared board

- `ViewSwitch` replaces the separate buttons of `CalendarGrid` (month, week, day, agenda) and the register tabs.
- Settings: ui.features section `view_switch` (migration 1047): `calendar_default`, `remember` (browser storage `pmis.view.<screen>`).
- `TasksBoard` draws through `BoardGrid` (new optional `cellTestid`); the move still opens the task action, nothing else changed.
- Not changed: the layout switch of Site Master and registers (already one `TableToolbar` view list); `MediaGeoMap` (an offline drawing of photo to site distance, not a tile map); `SiteMap` already uses `TileMap`.
- Tests: viewSwitch.test.tsx, kanbanBoards.test.tsx, calendarGrid.test.tsx, Playwright view-switch.spec.ts.
