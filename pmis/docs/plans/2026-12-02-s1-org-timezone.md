# Plan: organisation time zone

Spec: `docs/specs/s1-org-timezone.md`. Migration 2773, contract 0.15.2773.

1. Two definer functions on the existing `calc.timezone` row (db/sql + prisma mirror).
2. API `apps/api/src/org-zone`: holder, schema, service, controller; replace the literals.
3. Contract paths and schema; schema.d.ts regenerated.
4. Web: `lib/orgZone.ts`, hook, shell sync, Regional page, mocks, EN and AR keys, where-used text, tests.
5. Docs, Arabic changelog fragment, handover and relations-map lines.
