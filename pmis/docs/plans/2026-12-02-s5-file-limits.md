# Plan: files and exports limits

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

Spec: `docs/specs/s5-file-limits.md`. Migration 2771, contract 0.15.2771.

1. Setting and two definer functions (db/sql + prisma mirror, byte identical).
2. API `apps/api/src/file-limits`: holder, schema, service (30 s refresh), controller; four consumers read `fileLimit()`.
3. Contract paths and schemas; schema.d.ts regenerated.
4. Web: api hook, settings page in Data, mocks, EN and AR keys, where-used text, tests.
5. Docs, Arabic changelog fragment, handover and relations-map lines.

Reuse: the `settings` table and audited definer pattern (N-136 weather). No second settings store.
