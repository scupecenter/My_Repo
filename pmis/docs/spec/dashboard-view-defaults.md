# Server-wide dashboard view defaults (migration 0510, contract 0.15.208)

Settings > Dashboard gets a "Dashboard view defaults" panel: the default export format (xlsx or csv) of the Share / Export menu, and whether dashboard sections start open or collapsed. The user's own remembered choice (export format select, collapse buttons) stays as the override; until a user chooses, the server default applies.

- New setting `dashboard.view_defaults`, guarded like `ui.identity`; changed only through `admin_set_dashboard_view_defaults` (System Admin or an all-regions delegate of settings edit, reason, step-up, If-Match, audited `dashboard_view_defaults_update`). Everyone signed in can read it.
- API: `GET` and `PUT /settings/dashboard-view-defaults`. Migration 0510 (`db/sql/510_dash_view_defaults.sql` mirror, byte-identical). Contract history entry 0.15.208; the `version:` line is main's and untouched. No new table (no `data_reset_plan()` change). Additive only; no existing function replaced.
- Covered: Settings panel (EN and AR, RTL), the dashboard Share / Export menu and the collapse bar, mocks and both route lists, web tests (`dashboardViewDefaults.test.tsx`).
- Excluded: a DB-level API test for the new functions (the CI migration run exercises them); the default is global, not per tab or per role.
- Connections checked: Settings, Dashboard (the panel sits with the card layout and the finance readers pattern), the Share / Export menu (#439), the collapsible sections (#446), rights (settings edit, same as the other dashboard settings), audit log, gear quick access (unchanged). No register, template or link change.
- Auto-fill: the dashboard opens with the server default; the first choice a user makes is remembered for them.
