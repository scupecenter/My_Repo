# AI audit retention sweep (migration 1662)

Spec note for PR #1786, extracted from the diff against its base branch (`spec/ai-eval-set`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI audit retention sweep (migration 1662)
- Base branch: `spec/ai-eval-set`
- Size: 18 files changed, 290 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1662_ai_retention.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- aiset.retention_tip
- aiset.retention

## Strings added (key names)
- en (2): retention, retention_tip
- ar (2): retention, retention_tip

## Tests added
- the retention sweep (1662) (`apps/api/test/ai-foundation.test.ts`)
- ai_retention_tick deletes only the audit rows older than retention_days (`apps/api/test/ai-foundation.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1662_ai_retention/migration.sql`
- `apps/api/src/ai/ai.service.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/AiSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1662_ai_retention.sql`
Tests:
- `apps/api/test/ai-foundation.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-retention.md`
- `docs/ops/data-reset.md`
- `docs/spec/ai-foundation.md`
