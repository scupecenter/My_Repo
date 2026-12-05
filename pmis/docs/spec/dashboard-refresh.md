# Dashboard last updated and refresh (DB items 5 and 7)

At the top of the dashboard (header, before the settings link): "Updated <date and time>" (the site time zone, screen language), a refresh button and the auto refresh choice.

- Auto refresh is ON by default, every 5 minutes. Choices: off, 1, 5, 15 minutes (a personal choice of this browser, key `dash.refreshMin`; it also goes into the one Dashboard settings page, DB item 16). Never faster than 30 seconds, whatever is stored.
- Pauses while the tab is hidden; when the tab is shown again and a period has passed it refreshes once.
- Only live queries that are mounted are refetched (dashboard, F13 extras, ops, project status by phase, map, activity calendar, issues trend). The snapshot based cards (weekly S-curve, sparklines) keep their frozen values and are not refetched. A refetch with the same data keeps the same objects, so charts and the map do not replay their animation.
- Manual refresh does the same at once. Hidden in print.
- Per-card source stamp (item 5, second part): below, delivered 2026-12-02.
- Per-card source stamp (item 5, second part): every dashboard card shows "Updated <date and time> · Source: <name>" under its figures, from the newest read of the live query family that feeds the card (main dashboard, operations, site map, project status by phase). Personal choice of this browser (key `dash.cardStamp`, ON by default), switched together with the auto refresh period in Settings > Screens > Dashboard (`DashStampSettings`). Hidden in print. Assumptions: the spec gives no wording, default or card-to-source list; the family is picked by card test id (`stampSource`).
- No API, migration or permission change.

## Per-card stamps (2026-12-02, DB-5)

- Every dashboard card shows when its figures were last updated: the shared `Card` (`pages/dashboardBits.tsx`) takes `stampQuery` (the query that feeds the card) or `stampAt` (a query the card owns itself), and the dashboard provides the `dataUpdatedAt` of each query through `DashStampProvider`. The source stays in the card's `basisNote`; the stamp adds the time.
- Per-device switch `dash_card_stamps` in Settings > Screens > Interface ("On this device"), on by default like the other extras. No data and no permission is involved; snapshot cards keep their frozen values and their stamp shows the snapshot's load time.
