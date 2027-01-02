# U-13 plan

1. This PR: migration 4811 (mirrored), five doors, API, contract 0.15.4811, MSW mock, `usePersonalState`, tests, spec.
2. Family 1, nav: favourites, recent, collapsed, width, sites_open, auto move to the hook. Parity check: the sidebar renders the same from local only and from server only.
3. Family 2, dashboard: dash.prefs, defaultFilter, filtersSticky, exportFormat. The typed tables `dash_user_layouts` and `dash_user_templates` stay (relational).
4. Family 3, records and the rest: pins, recent, seen, site.layout, theme, brand, locale, log views, copy link, scroll.
5. A "Reset my view" button in Settings calls `resetPersonalState('')`.
Labels, record templates and other relational tables stay where they are.
