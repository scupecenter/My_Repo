# My Day: pin items and reorder the boxes (C5-12)

- 0.15.10550: "Pin to My Day" — pin a task or a PMO item from any box of the My Day
  page into one pinned section at the top, with its source badge and one-click
  unpin (`GET`/`POST /me/day/pins`). Every pin is resolved under the caller's
  rights and region scope; a gone, hidden or sourceless item stays visible as
  unresolved with its reason. The declared cap is the admin setting
  `ui.features` my_day.pins_limit (default 20).
- 0.15.10551: drag-and-drop reorder of the My Day boxes, saved per user and
  applied on every load (`GET`/`PUT /me/day/prefs`), with a keyboard alternative
  (up/down buttons) and a restore-default-order button. No box logic or source
  changes.
