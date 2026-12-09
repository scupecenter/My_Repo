# Dashboard screen settings (DB-P16)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

- `lib/dashScreen.ts`: the seeds of the six dashboard sections, `atDefaults`, `resetSections`, `previewLine`, and the clearing of `dash.*` browser keys.
- The card is the first on the Dashboard settings page; the option cards stay below it.
- Same save path and rights as every ui.features card.
- Migration : ui.features section `(none)`. Settings > Screens > Dashboard.
- Tests: dashScreen.test.ts, dashboardScreen.test.tsx, browser e2e dash-screen.spec.ts.

## Done (verified 2026-12-09)

- lib/dashScreen.ts (atDefaults, resetSections, previewLine, clearing of the browser keys)
- dashScreen.test.ts
- pages/settings/dashboardScreen.test.tsx
- e2e dash-screen.spec.ts
