# Plan: schedules

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Spec: `docs/specs/s3-schedules.md`. Migration 2772, contract 0.15.2772.

1. Setting `jobs.hours` and three definer functions (db/sql + migration mirror, byte identical).
2. API `apps/api/src/schedules`: holder with change listeners, schema, service (30 s refresh, run-now), controller. The three timers read `jobHour()` and set themselves again on a change.
3. Contract paths and schemas; schema.d.ts regenerated.
4. Web: api hook, Schedules page in Data, mocks, EN and AR keys, where-used text, tests.
5. Docs, Arabic changelog fragment, handover and relations-map lines.

Reuse: the `settings` table and audited definer pattern (N-136 weather, item 5 limits); `job_registry` and `job_runs` read, not changed; the existing public run methods of the jobs.

## Done (verified 2026-12-09)

- migration 2772_job_hours
- API schedules module (job-hours.ts, schedules controller/service/tests)
- docs spec present
