## Burnup وburndown والتدفق التراكمي للمراحل

### Added
- One read function, `dash_milestone_flow` (migration 9521), counts the frozen milestone states of the saved weekly site snapshots per snapshot date and milestone: applicable, done, open with the gate open, open with the gate closed. It reads the values as saved, recomputes nothing and adds no table, setting or grant.
- `GET /dashboard/milestone-flow` (`dashboard.view`, the caller's sites regions) and a "Milestones over time" section inside the progress curve card with three views: burnup (done against applicable), burndown (what remains) and cumulative flow (done, open with the gate open, open with the gate closed), for all milestones or one.
- Tests: the counts and the 403 and 422 answers of the endpoint, and the web helpers.

### Open
- Named baselines for scope changes stay with the Change Control work. A snapshot taken before a milestone existed has no row for it, so its line starts at its first snapshot.
