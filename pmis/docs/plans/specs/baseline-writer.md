# Baseline writer (AUTO-G8, migration 8024)

Tables `baseline_versions` and `baseline_entries` (0001) were read by the variance, dashboard, plan-freeze and dates code (`status = 'approved'`) but written by nothing on main.

- `baseline_create_draft(label, reason)`: next version number, status `draft`, one entry per site (not cancelled) and milestone from `baseline_proposal(site)` (0052). Sites without an MS1 date get no row.
- `baseline_approve(id, reason)`: a draft with entries becomes `approved`; the previous approved version becomes `superseded`, so readers see one approved version.
- `baseline_versions_json()`: the list.
- API: `GET /baselines`, `POST /baselines`, `POST /baselines/{id}/approve`. System Admin or a `baseline` delegate for all regions (`calc_require_admin('baseline', true)`), reason, audit through `calc_audit`. No new permission key; `GRANT SELECT, INSERT, UPDATE` on the two tables to `pmis_definer` (the owner of the doors).
- Not automatic: no job creates or approves a baseline. No Settings screen is built in this PR (API only).
