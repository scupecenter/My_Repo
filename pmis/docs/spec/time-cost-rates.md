# Hourly rates per role and labor cost per site (DB-F7)

Scope: a totals-only cost aggregate for users with the Invoices view, and rates per role as a Settings list.

- Migration 1840 (needs 1452 ENG-12 time tracking, `time_entries`): setting `finance.rates` = rows {role (roles.code), hourly, active}. Settings > Finance hub: a rates table, one row per role, add a role, switch a row off (never deleted), reason and audit. `GET`/`PUT /settings/finance-rates`: System Admin or a settings delegate (read: settings view; write: settings edit, all regions), If-Match.
- `time_cost_by_site(sites, from, to)`: hours x rate per site, TOTALS only. No person, task, date or note leaves the function. A person is priced by the role of the primary assignment held now (else the first active assignment by role code). Hours of a person whose role has no active rate are `unpriced_hours`, never guessed. Only finished, active entries. The caller needs the Invoices view; its regions bound the sites.
- Budget report: site lines get `labor_hours`, `labor_cost`, `labor_unpriced_hours`; the report gets `labor_included`. Shown beside the actual cost, NOT added to it (actual stays invoices + advances, so CPI does not change). Adding it to actual is a separate choice.
- The one permission-adjacent change: `time_entries` is under FORCE row level security with an own-rows policy. A second SELECT policy admits the role `pmis_definer` only (the owner of the totals function). The app role, a person and an admin still read only their own rows, and the functions of 0830 still filter by the actor. No other reader of time data is added.
- Contract 0.15.1062. Stacked on #796 (merged into this branch) and the budget stack. SQL runs in CI only.

- Re-pointed (2026-12-02, tech-lead decision): the canonical time tracking is ENG-12 (migration 1452, `time_entries` with `person_id`, `day`, `minutes`, timesheet weeks, daily maximum and lock). This feature adds no time table, screen or `/time-entries` route; it keeps only the hourly rates and the labor totals, now read from the ENG-12 `time_entries`. Migration renumbered 1057 to 1840 so it applies after 1452.
