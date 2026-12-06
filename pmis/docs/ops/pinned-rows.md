# Pinned rows (PIN-7)

A person pins a task on **My Work** or a site row on the **Daily Plan** and it stays at the top of its section.

- Pin or unpin with the pin button on the row, or right-click the row and choose **Pin row to top** / **Unpin row** (the shared row-actions menu of N-083: the rows carry `data-pinnable` + `data-pin-code` and the menu dispatches the `row-pin` event).
- Pinned rows come first in their section, each group in its normal order; unpinning puts the row back.
- The pins are the person's own and live in their profile pin list (`ui_prefs.sidebar.pins`, shared with site, view, Settings and card pins, at most 20 in all): key `task.<id>` on My Work, `plan.<site id>` on the Daily Plan (ids without hyphens). They follow the person to every device and nobody else can see them. No migration, table, permission key or grant: the list is the existing self-edit of the profile. A pin on a task that is closed or no longer the person's matches no row and drops out silently. Pins an earlier version kept in this browser (`localStorage` `pmis.rowpins.<screen>`) move into the profile once on the next visit, then are removed from the browser. Decision relayed via Main, 13:12 EET. When the list is full (20) a new pin is ignored.
- On/off under **Settings > Screens > Interface > "On this device" > Pinned tasks and sites** (ui.extra `pinned_tasks`, on by default). Off renders the rows untouched; the pins are kept for when it is switched back on.

Code: `apps/web/src/lib/rowPins.ts` (store + `useRowPins` hook + `pinnedFirst` ordering), `apps/web/src/components/PinButton.tsx`, wired in `apps/web/src/pages/MyWork.tsx` (pin code = task id, per bucket) and `apps/web/src/pages/DailyPlan.tsx` (pin code = site id).
