# Register calendar date drag (E13, R2-6)

Base: the unified drag layer (MO-4). Web only, no migration.

- `RegisterCalendar` takes `onMove`, `admin`, `onRefused`. A record dragged to another day saves the chosen date field through the page's `moveCard` (the normal edit path, If-Match, 8 second undo).
- `editRefusal` in `RegisterViews.tsx` is the one check (locked record, read only or locked field, no edit action). The board and the calendar use it. The server keeps the last word. No new rights logic.
- R2-6: `layoutsOf` already offers Calendar on every register with a date field and Map on every site scoped register, so the layouts reach all registers. Registers without a date field have no calendar, by design.
- Tests: `registerCalendar.test.tsx` (refusal path through the page, `onMove` call with field and day).
