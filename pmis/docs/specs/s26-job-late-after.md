# Settings review item 26: late jobs

Status: built in this PR (migration 2778, contract 0.15.2778). Stacked on the schedules PR (item 3), because the page it extends is there.

## What it does
Settings > Data > Schedules gets a "Late jobs" card. A job is late when its last run with outcome ok finished more than N hours ago. N is one whole number of hours (1 to 168) per job.

| Key | Default | job_runs name |
| --- | --- | --- |
| daily | 26 | daily |
| notification_policy | 3 | notification_policy |
| storage_purge | 26 | storage_purge |
| malware_rescan | 26 | malware_rescan |
| integrity | 26 | audit_integrity_check |

Each row shows one state: on time, late, no good run yet, or switched off (off in the job registry, from 1097). A job with no good run is "no good run yet", not late. The check only shows the state. It sends nothing and stops nothing.

## Data
Setting `jobs.late_after` in the existing `settings` table. Functions `job_late_after_json()`, `admin_save_job_late_after(jsonb,text,integer)` and `job_late_status()`: owner pmis_definer, EXECUTE to pmis_definer and pmis_app (the 2772 pattern; the EXECUTE grants are for the maintainer to confirm). `job_runs` stays closed to the app role and is read only inside `job_late_status()`. admin.settings edit for all regions, reason and If-Match on the save; admin.settings view for the read. Audit action `job_late_after_update`. No table, no permission key, no role.

## API
`GET` and `PUT /settings/schedules/late-after`. Strict body, 422 with the field path, 412 on a stale version, 428 without If-Match.

## Not done on purpose
No alert or notice on a late job. Lateness is not computed for jobs outside the five on the page. The existing backup missing check (24 h) is untouched.
