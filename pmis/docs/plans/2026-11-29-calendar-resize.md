# Register calendar: resize the end of a bar (E14)

No migration, no contract change, no permission change. Stacked on `feat/calendar-date-drag` (#1022).

- **Checked first**: the day, week, month and agenda switch is already in `CalendarGrid` (N-061). Date drag is #859 and #1022 (MO-4 drag layer). Resize was missing because a record had one date.
- **Change**: the Layout panel of a register calendar gets an **End date** field (`cale` in the URL and in saved views, never the start field). A record with an end later than its start is a bar over its days. The handle on its last day can be dragged to another day, or moved a day at a time with the left and right arrow keys; a record with no end date yet gets the handle on its start day. Dragging the bar moves the start and keeps its length (the end moves with it). Saved through the normal record edit (If-Match, field rights, locks and approvals as for any edit), one edit for both dates, with undo for 8 seconds.
- **Settings**: the End date field is a per-user layout choice, kept with saved views like the date field. The Display and layout defaults stay in Settings > Screens > Tables.
- **Not changed**: Sites calendar (its dates change only through tasks), My Work and other calendars (no second date field).
- **Tests**: `calendarGrid.test.tsx` (3 bar cases), `registerCalendar.test.tsx` (end field), Playwright `e2e/calendar-resize.spec.ts` (EN/AR).
