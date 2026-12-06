# Dashboard keyboard and still page (DB-P14)

Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

- `lib/dashKeys.ts`: pure `nextCard`, `useDashCardKeys`, `useDashStill`.
- `still` reuses the existing html[data-motion=reduced] rule and is removed when the page closes; a person's own choice stays.
- `motionReduced()` also reads the attribute so the charts stop animating.
- The shortcuts help lists J / K for the dashboard.
- Migration 1075: ui.features section `dash_keyboard`. Settings > Screens > Dashboard.
- Tests: dashKeys.test.tsx, shortcutsHelp.test.tsx, ui-features.test.ts, Playwright dash-keyboard.spec.ts.
