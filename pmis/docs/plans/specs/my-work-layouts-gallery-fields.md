# My Work layouts and the gallery card field count (DAY1-30, DAY1-32)

Display only. No grant, role, permission, visibility or audit change. Nobody sees a row they could not see before.

## DAY1-30: My Work uses the register View menu
- My Work opens the same Layout panel (LayoutPanel) as the registers. Layouts: list (default), board, gallery, feed, calendar, chart. The choice is kept in `?layout=` and remembered per user (`useRememberedView('my-work')`), in this order: address, then remembered view, then list.
- Gallery and feed reuse TaskCard. Calendar reuses CalendarGrid on the due date (planned date when there is none). Chart reuses ChartView, by bucket or SLA colour, bars or ring. The SLA segment filter and the + Filter tree apply to all of them.
- Deferred, on purpose: wide table, map, pivot, risk matrix and timeline. A task has no map position, no numeric axes and no stage rows, so these would show empty or invented data.
- Phones: the panel, grid and cards are the shared responsive components.

## DAY1-32: fields on a gallery card, and the colour key
- New display option `gcount` (1 to 6, default 3, was fixed at 3). Personal: Layout panel > gallery options. Default for everyone: Settings > Display (`display-default-gcount-N`). Migration 7100 patches the `table_display_seed` and the `admin_set_table_display` validation (additive, byte-identical mirror in db/sql).
- Colour key check against #321: the gallery ignored the value-colours switch (FieldValue got no `colors`). It now follows `display.colors`, and the panel shows the colours switch on the gallery too (`display-colors-gallery`).
- Fix found on the way: saved views rejected the personal `colors` and `card` keys (strict zod). The saved-view display schema now accepts `colors`, `card`, `gcount`.

## Rollout
One PR: API migration, openapi 0.15.7100, web, tests, docs. Rollback: the layouts fall back to list when `?layout=` is unknown; `gcount` unknown keys are dropped by cleanDisplay.
