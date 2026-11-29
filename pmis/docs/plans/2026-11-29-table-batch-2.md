# Table conversion batch 2 (TA-1, decR2-1)

Four more raw tables move onto `StandardTable` (TableKit prefs, column chooser, density, card list under 640px, group-by, summary, export): Online now (Users sub-tab), Announcements, Delegation, Active sessions (logs). Test ids of rows and actions are kept; the body id is now `<testid>-body` and the empty state `<testid>-empty`. Tests that used `closest('tr')` use `[role="row"]`.

Done 6 of about 94 raw tables (batch 1: Job runs, Deployments). Left out on purpose in this batch:
- Assignments, Users, Departments, Invitations: owned by #1024 and #1033.
- Manual items: rows hold inline editors and history panels, to convert with `rowExpand` in its own PR.
- Reconciliation, Templates, Workload, Security log, Export log, Activity report, Announcement results, Contractor performance and the rest: next batches.
