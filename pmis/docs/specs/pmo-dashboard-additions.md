# PMO dashboard additions (C1-8)

Migrations 10285, 10286. The three base boards (portfolio, intelligence, project) are the base templates of
R1-6/R1-7; the templates here reuse their tiles.

## Extra templates (10285)

Settings key `pmo.dashboard_templates` (JSON + version): three templates, each naming its base board, its tiles,
whether it is enabled, and for which scopes (`["*"]` = every scope).

- **program** (base board portfolio): program projects list, computed health per project, upcoming milestones,
  program risks.
- **contracts** (base board portfolio): contracts table, total and remaining value, due dates, contracts at risk.
- **finance** (base board portfolio): portfolio budget, CPI cost deviation, financial S-curve, EAC forecast.

Every tile is a computed EVM/health tile — no manual RAG — and carries a drill-down link. The templates are
changed only through `admin_set_pmo_dashboard_templates` (System Admin, reason, step-up, If-Match, audited).

`pmo_dashboard_preview(p_template_key)` returns one template with its tiles.
`pmo_dashboard_create_from_template(p_template_key, p_key, p_name, p_scope)` creates one dashboard in one click,
linked to its portfolio/program scope, and audits the creation (`pmo_dashboard_create`). A switched-off template,
or one not enabled for the scope, is refused. `pmo_dashboards_json()` lists the caller's own dashboards.
Table `pmo_dashboards` (KEEP): key, template_key, scope, definition, owner.

## Cross-filtering (10286)

One shared filter state (project/program/portfolio + time range) across all participating PMO boards. It travels
in the URL and is saved per user as `last_filter` in `pmo_user_prefs` (KEEP: user_id, favourite_dashboard,
pmo_role, last_filter). The participating boards live in `pmo.cross_filter_boards` — all PMO boards by default;
a board is switched off by removing it from the list (System Admin, reason, If-Match, audited).

`pmo_dashboard_read(p_key, p_filter)` reads one board with the filter: it validates the filter shape, reports
`filter_applied` (false when the board does not take part), and hides a board owned by someone else (`visible`
false) instead of revealing it. The filter only narrows: the definition is returned unchanged, so it never adds
rows. The board's own data endpoints apply the filter when they read their data; a project the caller cannot see
hides the board rather than revealing it. The same shared filter state is used by the in-report cross-filter
(C1-4) instead of a second mechanism.

## Default dashboards per role (10286)

Settings key `pmo.dashboard_defaults` (JSON): executive -> portfolio, PMO -> intelligence, delivery -> project,
changeable per scope (System Admin, reason, If-Match, audited). `pmo_my_dashboard()` returns the caller's
default: the favourite dashboard first (`pmo_user_prefs.favourite_dashboard`), else the board the role map
gives for the caller's stored PMO role (default pmo), else the first base board as a fallback. A mapped
dashboard that no longer exists or is not the caller's own is substituted the same way. The role-visibility
substitution of R1-8 (P1-13) plugs into this same step when R1-8 lands: a default board the caller cannot see
is substituted by one they can.

## API

`GET/PUT /pmo/dashboards/templates`, `GET /pmo/dashboards/templates/:key/preview`,
`GET /pmo/dashboards`, `POST /pmo/dashboards/from-template`, `GET /pmo/dashboards/:key` (with the shared
filter as query params), `GET /pmo/dashboards/mine`, `GET/PUT /pmo/dashboards/defaults`,
`GET/PUT /pmo/dashboards/cross-filter`, `GET/PUT /pmo/dashboards/prefs`.

## Web

`/pmo/dashboards`: the default board by role with a role picker and a favourite picker; the shared filter bar
(project/program/portfolio/from/to) with Apply and Reset, synced to the URL; the three templates with a
create-from-template form (key, name, scope); the caller's dashboards with an open action.

## Hub tabs (migration 12413, PMO cycle items 19-21)

The same page is the one PMO dashboard with a tab per hub: Boards (templates, cross-filter, defaults),
Financial Hub, Car Dispatcher Hub and Requests. `GET /pmo/dashboards/hubs` (`pmo_hub_dashboard_json`)
returns every card as a live reading of `pmo_funding_sources` / `pmo_funding_disbursements` and the latest
versions of the `car_dispatcher` and `financial_advances` registers — committed, received, remaining,
disbursed, open/overdue advances and outstanding by site; fleet total/available/maintenance, reserved, on
trip, waiting, overdue return, booked days this month, fleet expenses, by region and site; requests at the
Financial Advisor, at the Car Dispatcher, assignment letters awaiting PMO, open field trips and closed
today. No number is stored or hand-written; the page re-reads every 30 seconds and each card links to its
filtered list. Advance amounts follow the Finance hub visibility rule.

### Hub settings, visibility, by-project readings

The guarded setting `pmo.hub_dashboard` holds, per tab, an enabled switch and
the position codes that may open it, plus the settlement warning days; it is
changed only through `PUT /pmo/dashboards/hubs/settings` (System Admin, reason,
step-up, If-Match, audited), and the page shows the settings panel to a System
Admin. A tab is visible when enabled and the caller is a System Admin, holds
one of its positions, or has view permission on the hub register; a hidden tab
returns `null` with `visibility.<tab>=false` and leaks no numbers, and its tab
button is not shown. The finance tab also carries balance, allocated, spent,
remaining and the same readings by project; the cars tab carries utilisation
and bookings by project; every card links to the filtered register list it
counted. When the sister carriers merge their doors — the finance ledger
(#987) `pmo_finance_hub_dashboard(uuid)`, the fleet report (#3039)
`fleet_pmo_report(date, date)`, the unified requests (#1399)
`pmo_requests_dashboard(uuid)` — those readings are merged in and win.


## Menu hierarchy (PMO register unification, cross-cutting item 41)

The side menu follows one hierarchy: Dashboard (display only, live readings, every card opens the owning unit) >
Steering Committee (above PMO) > PMO (central registers and operational hubs: Car Dispatcher, Financial Hub,
Assignment Hub; Custody and Invoices remain independent registers that the Financial Hub reads, never a third
register) > Projects (Plan, Tasks, Site Hub; Dismantle is a Site Hub sub-menu inside the project, never PMO) >
Connect > Notifications (one central unit, not part of Connect) > AI/Ask > Work/Data/Library/Logs > Settings.
Group ids `home`, `registers`, `excel_workbook` and `admin` are kept so saved layouts stay valid; their labels
read Dashboard, PMO, Projects and Settings. Keys and routes are unchanged, so no link breaks. Screens are pinned
to their hierarchy heading in `navLayout` whatever group their own carrier declared (`steering_committee` to
Steering, `assignment_hub` to PMO, `dismantle` to Projects), so the hierarchy holds in any merge order. A legacy
saved layout gains the new headings in order with their screens moved into them; a custom layout is left as its
owner arranged it, pinned screens excepted. The PMO dashboards screen joins the Dashboard heading; like the PMO
entry it is web-only (opened by dashboard view) with no catalogue row in this PR. The assignment hub card on the
requests board opens `/assignment-hub`, the owning unit, not the daily plan.
