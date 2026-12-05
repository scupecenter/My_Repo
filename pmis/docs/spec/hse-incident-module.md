# HSE incident module (N-125)

Built on the Incidents & Security register (migration 0183). No second register, no duplicated structure. Off by default.

## What exists already (not rebuilt)
Register `incidents` (site-scoped, two approval levels, template TPL-INCIDENTS, module `incidents`), lists IncidentType, IncidentSeverity and IncidentCause, fields incident_date, severity, injured_count, root_cause, a free-text corrective_action and closed_date. Related open work: the HSE leading indicators register (links to incidents) and the HSE and quality hub on the company page. Neither carries incident rates, task-based corrective actions or a switch.

## Added (migration 2300, contract 0.15.2300)
- Setting `hse.incidents`, `enabled` false by default. Off leaves the register exactly as it is; only the new parts below answer 404 or do nothing while off.
- Classification: IncidentType gains Injury and Observation. The Settings lists decide which types and severities are recordable and which types are lost-time. All edited in Settings, Registers, HSE incidents.
- Corrective actions as tasks: child list `corrective_actions` on the incident (action, owner, due date, status from ActionStatus, closed date, task link), the same pattern as the action items of a meeting. Linking a task uses the existing task link column type, so the action is a task in the plan. The old free-text field stays.
- `lost_days` field.
- Table `hse_exposure_hours` (site, month, hours, note). Row level security by region (same read rule as other site tables), forced. Written only through the doors `hse_exposure_set` and `hse_exposure_remove`: system admin, or data entry on Incidents & Security in the region. No app-role grant on the table.
- Rates: `hse_incident_rates(from, to, group_by)` read only, security invoker, so the caller's row level security applies. Only approved, current records count. rate = recordable x rate_base_hours / hours.
- Notices: `hse_overdue_tick()` in the hourly notification step. Entry holders of the region get `hse_action_due` (due within warn_days) and `hse_action_overdue`, one per record and day. No-op while off.
- Screens: Settings, Registers, HSE incidents (switch and rules, audited, reason, If-Match). Page `/hse/incidents` (rates by month, site, region, severity or type; hours; a large Report an incident button that opens a new Incidents record; usable on a phone, 44 px targets, EN and AR).
- Dashboard: a tile on the Hub tiles card (incident count this year, recordable count and rate), shown only while the module is on and only to people who may read the incidents.
- Side menu: the entry HSE incidents (registers group, nav key `hse_incidents`, migration 2300 catalogue row). `me.nav` lists it only while the switch is on and the person holds the incidents view right; a System Admin sees it while on.
- Routes: GET /hse/incidents/config, /rates, /exposure, /settings; PUT /exposure, /settings; DELETE /exposure/{id}.

## Permissions and security
No new permission key. Reading uses the `incidents` view right, writing hours the `incidents` create or delete right plus data entry in the region, settings `admin.settings`. No grant is seeded; nobody gains access. Data reset: exposure rows go with their sites (cascade).

## Not changed
The register, its approvals, existing fields and lists, the Matrix, roles, grants, and security screens.
