# Plan: schedules

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Spec: `docs/specs/s3-schedules.md`. Migration 2772, contract 0.15.2772.

1. Setting `jobs.hours` and three definer functions (db/sql + prisma mirror, byte identical).
2. API `apps/api/src/schedules`: holder with change listeners, schema, service (30 s refresh, run-now), controller. The three timers read `jobHour()` and set themselves again on a change.
3. Contract paths and schemas; schema.d.ts regenerated.
4. Web: api hook, Schedules page in Data, mocks, EN and AR keys, where-used text, tests.
5. Docs, Arabic changelog fragment, handover and relations-map lines.

Reuse: the `settings` table and audited definer pattern (N-136 weather, item 5 limits); `job_registry` and `job_runs` read, not changed; the existing public run methods of the jobs.
