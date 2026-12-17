# C3-04 Time in state of a register record

Status: built in this PR (web only; the endpoint is contract 0.15.17). Source: deep review area 3, C3-04 (verdict: execute).

## Requirement
`GET /registers/{key}/records/{id}/time-in-state` was built (F1) but nothing showed it; tasks have the panel. Show it for register records, mirroring the task panel.

## Decision
- History tab of every register record (drawer and record page): a "Time in this state" block above the steps: the current state, working days in it and since when, then the recorded transitions oldest first (from, to, date, person, "Admin override" mark).
- Visibility is the record's (the server already checks view on the module and region). No new permission, endpoint, setting or migration.
- Mock API: the route is now served by the mock (transitions from the approval steps), so the screen runs in the demo build. EN and AR.
- Excluded: the aggregate per-register report (`useStateDurations`) exists already.

## Verification
`registersRealShapes.test.tsx` (the History tab shows the block for a record). Rollout: web only, read-only; revert the PR to undo.
