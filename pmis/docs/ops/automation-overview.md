# Automation overview and skipped-run notices

Contract 0.15.1514, migration 1514. Settings > Alerts > Automation overview (admins only).

## How it works
1. The overview lists every automatic switch of the workspace: the scheduler ticks (daily digest, alert rules, and the rest), the unattended-export switch, the skipped-run notices, the dashboard snapshot, the pm draft timer and its notices, and the daily-plan copy option. Each row shows the state, the last run and a link to the screen that owns the switch. The page is read only.
2. A scheduled export can be skipped: the exports security lock stops it, or the start fails or has an empty scope. The skip and its reason are recorded on the schedule (last error) and the next due moves on.
3. While "Skipped-run notices" is on (Settings > Data > Scheduled export, System Admin, a reason, audited), a skipped run notifies the schedule owner and every active System Admin, once per skipped run. Default off.
4. The pm draft timer has the same notices under its own switch (Settings > Screens > PM schedules, migration 1472).

## Recently removed index
Settings > Registers > Recycle bin carries a second, read-only table of retired admin objects (matrix cells, users, custom fields, templates, alert rules, saved views). It is OFF by default: a System Admin turns it on with a reason on the same screen (audited as `recently_removed_update`, migration 1603). While off, the list reads nothing. Hover hints explain each kind; nothing is restorable here.

## Audit and rights
The switch writes are audited (`export_skip_notify_update`, `recently_removed_update`) and need a System Admin with a reason and If-Match. The notices are ordinary in-app notifications (kind `export_skipped`).

## Not in this slice
The retention window of withdrawn files and merged-away sites and the merged-site flag on schedules are covered by #1531 and #1553. A schedule cannot be paused one by one; switch the timer or delete the schedule.
