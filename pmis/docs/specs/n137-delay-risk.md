# N-137 Predictive delay risk (spec)

Status: built in this PR. Date: 2026-12-02. Migrations 2790-2829 only.

## What it is
A risk score from 0 to 100 for every site, worked out by four transparent rules. No machine learning. Every point of the score can be traced to a rule, a count and a threshold, and the screen shows that breakdown. The score is read-only: it changes no state, owner, date or permission.

The score is shown as:
1. a Risk column in the Sites list (both layouts of the list; the Site Master menu lists keep their own Master columns, which are stored fields, not computed ones),
2. dashboard widgets (a Risk summary: count of sites per band, and the ten highest sites),
3. notifications through the existing alert rules (a new kind, see below).

The whole feature is off until a System Admin turns it on in Settings > Dashboard > Delay risk. With the switch off nothing is computed, no column, widget or notification appears.

## The four rules (closed catalogue, v1)
Each rule gives 0 to its weight in points. The score is the sum, capped at 100. A rule can be switched off on its own; weights are whole numbers 0 to 100.

| Code | Reads | Counts | Points |
| --- | --- | --- | --- |
| `milestone_open_tasks` | `task_instances` of the site | tasks not approved, not N/A, not skipped, with `planned_date` from `today - overdue_days` to `today + window_days` | `min(weight, weight * n / full_at)`, `full_at` = the count that gives the full weight |
| `repeated_snags` | `snags` of the site | snags opened in the last `days` days (status not cancelled), plus the ones still open | same shape, `full_at` configurable |
| `slow_approvals` | `task_instances` in review or approval | tasks whose current level has been open longer than `days` (from `level_opened_at`) | same shape |
| `late_warehouse_issue` | `wh_movements` | pending `issue` documents of the site older than `days` days | same shape |

Defaults (editable): weights 35, 25, 20, 20 (sum 100); windows 14 / 90 / 5 / 3 days; `full_at` 5 / 4 / 4 / 2.

Bands: the shared RAG context `delay_risk` of the unified engine (ENG-19; Settings > RAG thresholds, direction lower, defaults green up to 29, amber up to 59, red above). The server sends the band from `rag_colour`; this feature's own switch decides whether anything is scored and coloured, so the context's own switch is not needed.

## Base that is reused (nothing duplicated)
- Setting storage and guards: the `settings` table key `dashboard.delay_risk` with a guarded reader and writer, the pattern of `dashboard.progress_rag` (migration 572): admin.settings edit, reason, If-Match, one audit row.
- Existing forecast and RAG: the Risk figure sits beside the existing SPI and progress RAG; it does not replace or recompute them.
- Colour: the unified RAG engine (ENG-19). The band edges are its context `delay_risk`; the web colours the band with `RAG_TONE` of `lib/rag.ts`. The server returns the band (`green`, `amber`, `red`), never a colour.
- Notifications: the alert rules (migration 341). A new closed kind `site_delay_risk {band}` fires once per site per period when the site reaches the band; the dedupe table, audience, templates, EN/AR and mail routing are the alert rules' own.
- Region scope: every read runs under the caller's row security, so a user sees only the sites of their regions.

## Data contract
- `GET` and `PUT /settings/dashboard/delay-risk` (If-Match, reason): the setting.
- `GET /dashboard/delay-risk` (filters `band`, `site_id`, `limit`): `{enabled, summary:{green, amber, red}, items:[{site_id, site_code, region_id, score, band, parts:[{code, count, points, threshold_days}]}]}`. With the switch off it returns `enabled:false` and no items. One site's breakdown is the same call with `site_id`; the column tooltip shows it.
- Contract 0.15.1700: schemas `DelayRisk`, `DelayRiskInput`, `DelayRiskList`, `DelayRiskSite`, `DelayRiskPart`.

## Screens (phones included)
- Settings > Dashboard > Delay risk: switch (default off), one card per rule (on/off, weight, window, full-at), band limits, a live preview of the score of the ten highest sites, save with reason.
- Risk column: a coloured chip with the score, tap or hover shows the four parts; sortable and filterable by band; hidden when the switch is off; on phones it is a chip in the card header.
- Dashboard widgets: "Delay risk" summary card (three counts that open the filtered list) and "Highest risk sites" list.
- Everything in English and Arabic, logical insets, no fixed pixel text.

## Not in v1
No prediction of dates, no per-user weights, no history chart of the score, no automatic action on a site.

## Objects this adds (for the owner review in the PR body)
- Setting row `dashboard.delay_risk` (no new table).
- Functions (search_path pinned, owner pmis_definer): `delay_risk_catalogue()`, `delay_risk_json()`, `admin_save_delay_risk(jsonb, text, integer)` (SECURITY DEFINER) and `site_delay_risk_all()` (SECURITY INVOKER, row security applies). Four new EXECUTE grants to `pmis_app` and `pmis_definer` (migration 2790).
- Alert rule kind `site_delay_risk {band}` (migration 2791): the kind check, `alert_rule_params_errs()` and `alert_rules_run()` are patched in place, as earlier kinds did. No new table, no new grant.
- No new permission key and no change to any existing grant or policy.
