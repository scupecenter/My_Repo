# Status-update teams as a Settings list (audit B7)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.



Problem: the team of a weekly status update was fixed in code: the database CHECK (`status_updates.team IN
('cw','te')`, 0030), the API validator enum and the web select and labels (`weekly.team_cw` / `weekly.team_te`). A new team
meant a deploy.

Design (the list catalogue of 0056; the codes are NOT fixed):
- A critical list `StatusUpdateTeam` in Settings > Registers > Lists, seeded cw and te. Unlike SiteStatus (0849) the
  codes are not guarded: nothing in the posting, digest or dashboard logic branches on a particular team, so admins
  may add, rename, reorder, recolour and deactivate teams without a deploy. Health (on_track / at_risk / off_track),
  the calendar kinds and the label colours stay fixed: they carry system meaning.
- `x_status_post` validates the team against the active values of the list and stores the resolved code, exactly
  like a register list field (0056 `reg_list_value`); the column CHECK is dropped. The table is written only by
  `x_status_post` / `x_status_edit` (SECURITY DEFINER) and RLS refuses every direct write, so the list cannot be
  bypassed. Existing rows keep their codes; a deactivated team keeps its updates, and the filter still accepts the
  code (any value of the list, active or not).
- Web: the form select and the row labels read the list (`useListCatalogue`), with the two system teams and their
  i18n labels as the fallback until the list loads (and for a code the list no longer holds).

Not changed: grants, RLS, who may post or edit an update, the health enum, the week logic, the audit rows.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Critical list StatusUpdateTeam in Settings > Registers > Lists, seeded cw and te | migration 1501_status_update_teams_list |
| 2 | x_status_post validates the team against the active list values and stores the resolved code | 1501 migration line 28 |
| 3 | Column CHECK dropped | 1501 migration line 57 |
| 4 | Existing rows keep codes; deactivated team keeps its updates; filter accepts any list value | 1501 migration; StatusUpdates.tsx |
| 5 | Web form select and labels read the list with fixed fallback | pages/StatusUpdates.tsx line 51 useListCatalogue |
