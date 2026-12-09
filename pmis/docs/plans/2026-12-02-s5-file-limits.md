# Plan: files and exports limits

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.



Spec: `docs/specs/s5-file-limits.md`. Migration 2771, contract 0.15.2771.

1. Setting and two definer functions (db/sql + ORM mirror, byte identical).
2. API `apps/api/src/file-limits`: holder, schema, service (30 s refresh), controller; four consumers read `fileLimit()`.
3. Contract paths and schemas; schema.d.ts regenerated.
4. Web: api hook, settings page in Data, mocks, EN and AR keys, where-used text, tests.
5. Docs, Arabic changelog fragment, handover and relations-map lines.

Reuse: the `settings` table and audited definer pattern (N-136 weather). No second settings store.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Setting and two definer functions (db/sql + ORM mirror byte identical), migration 2771 | apps/api/prisma/migrations/2771_file_limits (file_limits_json and writer) |
| 2 | API apps/api/src/file-limits: holder, schema, service (30 s refresh), controller; four consumers read fileLimit() | apps/api/src/file-limits/{file-limits,file-limits.schema,file-limits.service,file-limits.controller}.ts; fileLimit( used by 9 call sites outside the module |
| 3 | Contract paths and schemas; schema.d.ts regenerated | openapi /settings/file-limits; 0.15.2771 history entry |
| 4 | Web: hook, settings page in Data, mocks, EN/AR keys, where-used text, tests | pages/settings/FileLimitsSettings.tsx and FileLimitsSettings.test.tsx |
| 5 | Docs, Arabic changelog fragment, handover and relations-map lines | 0.15.2771 entry in openapi history; HANDOVER row (fragment folder in use) |
