# Plan: organisation time zone

Spec: `docs/specs/set-prop-1-org-time-zone.md`. Migration 4873, contract 0.15.4873.

1. Three definer functions over the existing `calc.timezone` setting (db/sql + prisma mirror, byte identical).
2. API `apps/api/src/org-time-zone`: schema, service, controller. The process cache `orgTimeZone()` sits in `schedules/job-hours.ts` and the job timers set themselves again on a change.
3. Every name written in the code now reads the zone: insights, library, filter catalogue, mute-until date, storage and integrity timers, photo clock.
4. Contract path and schemas; schema.d.ts patched by hand for the new paths.
5. Web: api hook, Time zone page in Data, mocks, EN and AR keys, where-used text, tests.
6. Docs, customer page, Arabic changelog fragment, handover line.

Reuse: the `settings` table, the key `calc.timezone`, and the audited definer pattern of Schedules (2772).
