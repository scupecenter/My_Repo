# Register screens at 390px: audit and fixes

Audit by source read (no render; the app cannot run here) of pages/Register.tsx, RegisterViews (wide, board, calendar, timeline), RegisterDrawer, RegisterRiskMatrix, RegisterBatch.

OK as is: the record drawer (`DrawerFrame` has `max-w-full`); the timeline, the risk matrix and the batch table scroll sideways inside a scroll box (`overflow-x-auto`).
Fixed here: the shared calendar (register calendar view) showed a seven-column month, about 50px per day. It now opens as the list view below 768px; the view buttons still switch. From 768px up nothing changes.
Fixed earlier in the chain: list rows as cards with a select-all row (#2395); bars above the tab bar only when it is on (#2390).
Not covered, candidate rows: the wide (virtualised grid) and board layouts have not been audited for 390px beyond reading; other screens that use CalendarGrid get the same default.
