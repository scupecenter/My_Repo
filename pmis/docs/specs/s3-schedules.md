# Settings review item 3: schedules

Status: built in this PR (migration 2772, contract 0.15.2772).

## What it does
Settings > Data > Schedules (admin only) has three parts.

1. **Hours.** The hour (0 to 23, organisation time zone) of the four nightly jobs. Each default is the former hour, so nothing changes until a value is saved.

| Key | Default | Job |
| --- | --- | --- |
| daily | 02 | daily job (SLA sets, reminders, snapshots, notices) |
| storage_purge | 03 | purge of expired zip exports |
| malware_rescan | 04 | rescan of files stored while the scanner was down |
| integrity | 03 | integrity check of the audit and security logs |

A saved hour sets the timers again at once.

2. **Run now.** A button per job (the four above and the hourly notification policy step). It asks for a reason, writes one audit row `job_run_now`, starts the job and answers at once. The run is a row of Logs > Job runs. The daily job and the policy step already refuse to run twice together.
3. **Switches.** The job registry (on or off, from migration 1097) is listed read-only; the switch stays in Logs > Job runs.

## Data
Setting `jobs.hours` in the existing `settings` table. Functions `job_hours_json()`, `admin_save_job_hours(jsonb,text,integer)` and `admin_audit_job_run_now(text,text)`: owner pmis_definer, EXECUTE to pmis_definer and pmis_app. admin.settings edit for all regions, reason, If-Match on the save. Audit actions `job_hours_update` and `job_run_now`. No table, no permission key, no role.

## Not done on purpose
Intervals (the hourly policy step) stay in the code. The organisation time zone is a separate item. A job is never added or deleted here.
