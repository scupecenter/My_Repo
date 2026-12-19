# Table conversion batch 3 and fixed text sizes (TA-1, decR2-1)

Three more raw tables move onto `StandardTable`: Export log, Activity report (per user), Contractor performance. Test ids are kept; `closest('tr')` and `tbody tr` selectors in tests became `[role="row"]`; the read-only test of Contractor performance now checks the rows (the toolbar has buttons).

Done 9 of about 94 raw tables (batch 1: 2, batch 2: 4, batch 3: 3). Next: Reconciliation, Templates, Workload, Security log, Announcement results, Manual items (rowExpand), contractor tabs, the rest.

Text sizes: every fixed pixel text size set by class, style or CSS (14 places: Avatar, Sites timeline, Register timeline, Master grid, Gantt, Identity, team scope, Format rules editor, New badge, Notification panel, Tile map, Register drawer, Field page, Interface settings, Pipeline, the stage node in index.css) is now in rem, so the text size and density settings scale them. Chart canvas text (ECharts) stays in pixels by design: the canvas takes numbers only.
