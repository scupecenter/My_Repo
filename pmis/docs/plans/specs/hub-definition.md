# Spec: one hub definition over widgets (LH-8)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Goal: one widget card and one grid for every hub, widgets declared as data. Behavior identical.

- `HubWidget`: icon, title, optional count badge, optional link; test id prefixes come from the hub (`DATA_HUB_IDS`, `FINANCE_HUB_IDS`).
- `HubWidgetDef { id, enabled, render }`, `HubGrid`, `anyHubWidget`.
- Data hub: 5 widgets moved to the definition (the quick bar stays above the grid). Finance hub: 6 cards moved (advances, invoices, budget, outstanding, links, templates; the budget and outstanding cards were added on main after this change started and joined the definition on the 2026-12-01 refresh).
- Tests: existing hub tests unchanged and green; `hubWidget.test.tsx` for the shared parts.

## Done (verified 2026-12-09)

- components/HubWidget.tsx (HubWidget, HubGrid, anyHubWidget, DATA_HUB_IDS and FINANCE_HUB_IDS)
- hubWidget.test.tsx
