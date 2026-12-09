# Dashboard keyboard and still page (DB-P14)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

- `lib/dashKeys.ts`: pure `nextCard`, `useDashCardKeys`, `useDashStill`.
- `still` reuses the existing html[data-motion=reduced] rule and is removed when the page closes; a person's own choice stays.
- `motionReduced()` also reads the attribute so the charts stop animating.
- The shortcuts help lists J / K for the dashboard.
- Migration 1075: ui.features section `dash_keyboard`. Settings > Screens > Dashboard.
- Tests: dashKeys.test.tsx, shortcutsHelp.test.tsx, ui-features.test.ts, browser e2e dash-keyboard.spec.ts.

## Done (verified 2026-12-09)

- lib/dashKeys.ts
- 1075_dash_keyboard + mirror
- dashKeys.test.tsx
- shortcutsHelp.test.tsx
- e2e dash-keyboard.spec.ts
