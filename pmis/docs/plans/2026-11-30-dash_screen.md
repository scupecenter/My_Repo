# Dashboard screen settings (DB-P16)

- `lib/dashScreen.ts`: the seeds of the six dashboard sections, `atDefaults`, `resetSections`, `previewLine`, and the clearing of `dash.*` browser keys.
- The card is the first on the Dashboard settings page; the option cards stay below it.
- Same save path and rights as every ui.features card.
- Migration : ui.features section `(none)`. Settings > Screens > Dashboard.
- Tests: dashScreen.test.ts, dashboardScreen.test.tsx, Playwright dash-screen.spec.ts.
