# Plan: complete job registry (gap 31)

Spec: `docs/specs/g31-job-registry-complete.md`. Migration 4180.

1. Seed the four rows (db/sql + prisma mirror, byte identical).
2. `jobs.service.ts`: `jobEnabled(code)` at the top of alertRules, linkTriggers, calendarYearReset and snapshot.
3. Tests: a file check that the mirror matches and each seeded step is guarded; the DB test of the nine seeds now lists thirteen.
4. Docs, Arabic changelog fragment, handover and relations-map lines.

Reuse: job_registry, job_enabled(), job_registry_json(), admin_save_job_registry() unchanged.
