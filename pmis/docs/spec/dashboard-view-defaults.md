# Dashboard view defaults (server-wide)

Follow-up to the Share / Export menu and the collapsible dashboard sections.

## What

- Settings, Dashboard: a "Dashboard view defaults" panel with two options:
  the default export format (xlsx or csv) of the Share / Export menu, and
  whether the dashboard sections start open or collapsed.
- The user's own remembered choice (export format select, collapse buttons)
  stays as the override; until a user chooses, the server default applies.

## Setting

- New setting `dashboard.view_defaults`, guarded like `ui.identity`.
- Changed only through `admin_set_dashboard_view_defaults` (System Admin or an
  all-regions delegate of settings edit, with reason, step-up and If-Match;
  audited as `dashboard_view_defaults_update`).
- Everyone signed in can read it.

## API

- `GET /settings/dashboard-view-defaults`
- `PUT /settings/dashboard-view-defaults`

## Data and contract

- Migration `0510_dash_view_defaults` (mirror `db/sql/509_dash_view_defaults.sql`).
  Additive only; no existing function replaced, no new table (no
  `data_reset_plan()` change).
- Contract history entry 0.15.208 at the end of the Versions list.

## Coverage

- Settings panel in EN and AR (RTL), the dashboard Share / Export menu and the
  collapse bar, mocks and both route lists.
- Web tests: `dashboardViewDefaults.test.tsx`, `dashboardCollapse.test.tsx`.
- Excluded: a DB-level API test for the new functions (the CI migration run
  exercises them); the default is global, not per tab or per role.
