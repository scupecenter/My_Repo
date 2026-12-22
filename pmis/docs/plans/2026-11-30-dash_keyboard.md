# Dashboard keyboard and still page (DB-P14)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- `lib/dashKeys.ts`: pure `nextCard`, `useDashCardKeys`, `useDashStill`.
- `still` reuses the existing html[data-motion=reduced] rule and is removed when the page closes; a person's own choice stays.
- `motionReduced()` also reads the attribute so the charts stop animating.
- The shortcuts help lists J / K for the dashboard.
- Migration 1075: ui.features section `dash_keyboard`. Settings > Screens > Dashboard.
- Tests: dashKeys.test.tsx, shortcutsHelp.test.tsx, ui-features.test.ts, Playwright dash-keyboard.spec.ts.
