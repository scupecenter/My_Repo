# Dashboard screen settings (DB-P16)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- `lib/dashScreen.ts`: the seeds of the six dashboard sections, `atDefaults`, `resetSections`, `previewLine`, and the clearing of `dash.*` browser keys.
- The card is the first on the Dashboard settings page; the option cards stay below it.
- Same save path and rights as every ui.features card.
- Migration : ui.features section `(none)`. Settings > Screens > Dashboard.
- Tests: dashScreen.test.ts, dashboardScreen.test.tsx, Playwright dash-screen.spec.ts.
