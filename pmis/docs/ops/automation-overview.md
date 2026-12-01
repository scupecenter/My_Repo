# Automation overview and skipped-run notices

Contract 0.15.1514, migration 1514. Settings > Alerts > Automation overview (admins only).

## How it works
1. The overview lists every automatic switch of the workspace: the scheduler ticks (daily digest, alert rules, and the rest), the unattended-export switch, the skipped-run notices, the dashboard snapshot, the pm draft timer and its notices, and the daily-plan copy option. Each row shows the state, the last run and a link to the screen that owns the switch. The page is read only.
2. A scheduled export can be skipped: the exports security lock stops it, or the start fails or has an empty scope. The skip and its reason are recorded on the schedule (last error) and the next due moves on.
3. While "Skipped-run notices" is on (Settings > Data > Scheduled export, System Admin, a reason, audited), a skipped run notifies the schedule owner and every active System Admin, once per skipped run. Default off.
4. The pm draft timer has the same notices under its own switch (Settings > Screens > PM schedules, migration 1472).

## Comment search and status-update comments
Search finds the comments on meetings records (group Meetings) and on weekly status updates (group Status updates); a hit deep-links to the comment and highlights it. Status updates carry a comment thread (the shared comments table, migration 1604): anyone who can read the update can comment, mentions follow the usual rule, and a team update (no region) takes no comments yet. Writes are audited (`status_update_comment`).

## Audit and rights
The switch writes are audited (`export_skip_notify_update`, `status_update_comment`) and need a System Admin with a reason and If-Match. The notices are ordinary in-app notifications (kind `export_skipped`).

## Not in this slice
The retention window of withdrawn files and merged-away sites and the merged-site flag on schedules are covered by #1531 and #1553. A schedule cannot be paused one by one; switch the timer or delete the schedule.
