# Pinned rows (PIN-7)

A person pins a task on **My Work** or a site row on the **Daily Plan** and it stays at the top of its section.

- Pin or unpin with the pin button on the row, or right-click the row and choose **Pin row to top** / **Unpin row** (the shared row-actions menu of N-083: the rows carry `data-pinnable` + `data-pin-code` and the menu dispatches the `row-pin` event).
- Pinned rows come first in their section, each group in its normal order; unpinning puts the row back.
- The pins are kept **in this browser only** (`localStorage` key `pmis.rowpins.<screen>`, screens `my-work` and `daily-plan`). Nothing is sent to the server, nothing is shared with other people, no permission or data changes.
- On/off under **Settings > Screens > Interface > "On this device" > Pinned tasks and sites** (ui.extra `pinned_tasks`, on by default). Off renders the rows untouched; the pins are kept for when it is switched back on.

Code: `apps/web/src/lib/rowPins.ts` (store + `useRowPins` hook + `pinnedFirst` ordering), `apps/web/src/components/PinButton.tsx`, wired in `apps/web/src/pages/MyWork.tsx` (pin code = task id, per bucket) and `apps/web/src/pages/DailyPlan.tsx` (pin code = site id).
