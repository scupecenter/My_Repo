# Plan: late jobs

Spec: `docs/specs/s26-job-late-after.md`. Migration 2778, contract 0.15.2778.

1. Setting `jobs.late_after` and three definer functions (db/sql + prisma mirror, byte identical).
2. API: `job-late.ts` (defaults, range), strict schema, `getLate` and `putLate` in the schedules service, two routes.
3. Contract paths and schemas; schema.d.ts updated by hand to match.
4. Web: hooks, "Late jobs" card, mocks, EN and AR keys, route lists, tests.
5. Docs, Arabic changelog fragment, handover and relations-map lines.

Reuse: the `settings` table and audited definer pattern; `job_runs` and `job_registry` read, not changed.
