# Spec: one hub definition over widgets (LH-8)

Goal: one widget card and one grid for every hub, widgets declared as data. Behavior identical.

- `HubWidget`: icon, title, optional count badge, optional link; test id prefixes come from the hub (`DATA_HUB_IDS`, `FINANCE_HUB_IDS`).
- `HubWidgetDef { id, enabled, render }`, `HubGrid`, `anyHubWidget`.
- Data hub: 5 widgets moved to the definition (the quick bar stays above the grid). Finance hub: 4 cards moved.
- Tests: existing hub tests unchanged and green; `hubWidget.test.tsx` for the shared parts.
