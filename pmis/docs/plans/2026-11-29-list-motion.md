# List motion (MO-5)

- `FlipList` wraps a list: after each render it compares the offsets of its children (`data-flip-key`) with the previous render and animates moved children from the old offset (Web Animations API, 200 ms) and new children in. A removed child closes up: the others glide into the gap.
- `AnimatedValue` counts a plain number or a plain formatted figure from the old to the new value (about 400 ms); other text is shown as it is.
- Off by itself when `motionReduced()` (MO-1, Settings choice or system), under `/field`, and above 120 rows. Without the app providers the list is a plain element.
- Used by `BoardGrid`, Inbox, Approvals, My Work (rows and counters), the register table, `RegisterGrid`, `WideTable` and the dashboard `Kpi`. The virtualized Sites list is not wrapped: its rows are recycled while scrolling, which would read as adds and moves.
- Migration 1069: ui.features section `list_motion` {`rows`, `counters`}, both false. Settings > Screens > Interface, card List motion.
- Tests: listMotion.test.tsx, ui-features.test.ts, Playwright list-motion.spec.ts.
