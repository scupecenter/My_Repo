# Spec: one hub definition over widgets (LH-8)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Goal: one widget card and one grid for every hub, widgets declared as data. Behavior identical.

- `HubWidget`: icon, title, optional count badge, optional link; test id prefixes come from the hub (`DATA_HUB_IDS`, `FINANCE_HUB_IDS`).
- `HubWidgetDef { id, enabled, render }`, `HubGrid`, `anyHubWidget`.
- Data hub: 5 widgets moved to the definition (the quick bar stays above the grid). Finance hub: 6 cards moved (advances, invoices, budget, outstanding, links, templates; the budget and outstanding cards were added on main after this change started and joined the definition on the 2026-12-01 refresh).
- Tests: existing hub tests unchanged and green; `hubWidget.test.tsx` for the shared parts.
