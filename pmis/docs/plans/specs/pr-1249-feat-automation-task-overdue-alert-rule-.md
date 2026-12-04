# feat(automation): task_overdue alert rule kind (FR-10)

Spec note for PR #1249, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(automation): task_overdue alert rule kind (FR-10)
- Base branch: `main`
- Size: 16 files changed, 278 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 1158_alert_task_overdue.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (5): kind_task_overdue, kind_task_overdue_help, overdue_days, overdue_task, overdue_task_hint
- ar (5): kind_task_overdue, kind_task_overdue_help, overdue_days, overdue_task, overdue_task_hint

## Tests added
- task_overdue alert rule (1158) (`apps/api/test/alert-rules.test.ts`)
- checks its params and fires once per overdue open task and due date, none for a task not late enough or approved (`apps/api/test/alert-rules.test.ts`)
- task_overdue asks for the days late (1 to 365) and an optional task code, and blocks a bad day count (`apps/web/src/pages/settings/AlertRules.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1158_alert_task_overdue/migration.sql`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `db/sql/1158_alert_task_overdue.sql`
Tests:
- `apps/api/test/alert-rules-api.test.ts`
- `apps/api/test/alert-rules.test.ts`
- `apps/web/src/pages/settings/AlertRules.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-automation-rules-task-overdue.md`
- `docs/customer/README.md`
- `docs/ops/automation-rules.md`
