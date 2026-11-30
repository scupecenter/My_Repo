# Job safety and the notice path

- Setting `jobs.health` (Settings): on switch `jobs.health.enabled` and grace minutes. Off means no missed-run notice.
- `job_health_json()` reports the 02:00 daily job and the hourly notification tick: last run, latest next-run time, on time / missed / never. `GET /admin/job-health` and the System Health block show it.
- `job_missed_check()` runs on its own 5-minute timer, apart from the jobs it watches, and writes the notice `job_missed` to the System Admins once per job and day.
- `job_missed` is in the notification policy catalogue (system category, System Admins only), so the policy switch, channels, matrix and rate cap apply and outbound webhooks can carry it. Security alerts are untouched.
- Failed webhook deliveries (Settings > Integrations > Outbound): Retry per row and Retry all failed (`admin.settings` edit).
- No new table. Migration 1146, mirror `db/sql/1145_job_safety_notice_path.sql`.
