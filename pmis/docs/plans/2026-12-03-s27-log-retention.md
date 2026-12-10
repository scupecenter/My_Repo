# Plan: retention of the non-security logs in one place

Spec: `docs/specs/s27-log-retention.md`. Migration 3272, contract 0.15.3272.

1. Migration 3272 (db/sql + prisma mirror, byte identical): `log_retention_overview()`, `admin_set_mail_retention(integer,text,integer)`, guarded-key triggers for `mail.retention_days`, definer ownership and EXECUTE grants by convention.
2. API `apps/api/src/settings/log-retention.{controller,service}.ts`: `GET /settings/log-retention-overview`, `PUT /settings/mail-outbox-retention` (reason, If-Match). Registered in `app.module.ts`.
3. Contract: paths, `LogRetentionOverview`, `MailOutboxRetention`, `MailOutboxRetentionInput`, Versions-list line; schema.d.ts regenerated.
4. Web: `api/logRetention.ts`, `LogRetentionOverview.tsx` (rows + mail editor dialog), Data tab section `log-retention` (adminOnly) and route, EN and AR keys, where-used entry, mocks in `handlers.p9.ts`, `realApi.ts` rows, tests.
5. Docs, handover line. No changelog edits (standing rule), no table, no key, no permission.

Reuse: the recycle bin editor pattern (249), the guarded settings keys (0072), the existing retention keys of 0055/0067, 0250, 0529 and 0044.
