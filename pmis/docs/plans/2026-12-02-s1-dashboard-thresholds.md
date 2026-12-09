# Plan: dashboard thresholds

Spec: `docs/specs/s1-dashboard-thresholds.md`. Migration 2780, contract 0.15.2780.

1. Setting and two definer functions (db/sql + prisma mirror, byte identical).
2. API `apps/api/src/dashboard-thresholds`: holder, schema, service (30 s refresh), controller; `invoicesSummary` and `staleSummary` read `dashThreshold()`.
3. Contract paths and schemas; schema.d.ts regenerated.
4. Web: api hook, card in Settings > Screens > Dashboard, mocks, EN and AR keys, tests.
5. Docs, Arabic changelog fragment, relations-map line.

Reuse: the `settings` table and the audited definer pattern (same as files.limits). No second settings store.
