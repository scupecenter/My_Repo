# Project Status card first (DB-C, DB-1)

On a dashboard tab that has no saved layout, the card "Health index and Project Status" (`health_ps`, the weights card) leads the tab, ahead of the map. A saved layout (Settings > Dashboard, global or personal) always wins, and the card stays hideable per tab. Implemented as `DEFAULT_FIRST` in `pages/dashboardLayout.ts`, used by `tabRows`, so the Settings editor shows the same order. No API, migration or permission change. Applies to all three tabs.
