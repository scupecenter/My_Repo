# feat(logs): audit log retention with archive-before-purge, never purged by default, settable 365-3650 days (migration 1844)

Spec note for PR #1809, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(logs): audit log retention with archive-before-purge, never purged by default, settable 365-3650 days (migration 1844)
- Base branch: `main`
- Size: 28 files changed, 1018 insertions(+), 70 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1844_audit_log_retention.sql, 1845_audit_archive_export.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /archive (`apps/api/src/logs/logs.controller.ts`)
- POST /archive/exports (`apps/api/src/logs/logs.controller.ts`)
- GET /archive/exports/:id/download (`apps/api/src/logs/logs.controller.ts`)

## Contract paths added
- /audit-log/archive
- /audit-log/archive/exports
- /audit-log/archive/exports/{id}/download

## Schema models added
- none

## Settings keys referenced
- ret.audit
- ret.minimum
- ret.audit_note

## Strings added (key names)
- en (5): audit_fixed, audit, audit_note, export_archive, export_archive_hint
- ar (5): audit_fixed, audit, audit_note, export_archive, export_archive_hint

## Tests added
- migration 1844: audit_log retention (`apps/api/test/audit-log-retention.test.ts`)
- retention defaults to never (null), set/get validates the floor, and null is accepted back
- the purge archives the expired prefix, deletes it and the chain verifies past it; the reader doors the archive (`apps/api/test/audit-log-retention.test.ts`)
- exports the archived prefix as CSV; admin-only, requester-only download, audited (migration 1845) (`apps/api/test/audit-log-retention.test.ts`)
- a System Admin exports the archived prefix; the auditor sees no archive button (migration 1845) (`apps/web/src/pages/logs/logs.test.tsx`)
- the auditor sees no archive export button (`apps/web/src/pages/logs/logs.test.tsx`)
- shows minimums including the audit log, and warns on a reduction (`apps/web/src/pages/phase3b.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1844_audit_log_retention/migration.sql`
- `apps/api/prisma/migrations/1845_audit_archive_export/migration.sql`
- `apps/api/src/documents/zip.service.ts`
- `apps/api/src/logs/job-runs.service.ts`
- `apps/api/src/logs/logs.controller.ts`
- `apps/api/src/logs/logs.service.ts`
- `apps/web/src/api/logs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/policy.ts`
- `apps/web/src/mocks/handlers.logs.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/logs/AuditLog.tsx`
- `apps/web/src/pages/settings/Retention.tsx`
- `contracts/openapi.yaml`
- `db/sql/1844_audit_log_retention.sql`
- `db/sql/1845_audit_archive_export.sql`
Tests:
- `apps/api/test/audit-log-retention.test.ts`
- `apps/web/src/lib/lib.test.ts`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-audit-archive-export.md`
- `docs/changelog-fragments/2026-12-02-audit-log-retention.md`
- `docs/spec/audit-log-retention.md`
