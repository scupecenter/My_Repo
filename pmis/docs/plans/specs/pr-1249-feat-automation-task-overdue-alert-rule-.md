# task_overdue task_code filter and site/date placeholders (FR-10, PR #1249)

Spec note for PR #1249, reworked 2026-12-06 as an enhancement stacked on PR #3412. It states what the PR contains and adds no scope.

## Covering spec
FR-10 Automation rules, in-scope part. The canonical kind is GAP2-02 in #3412 (migration 8202); this note covers only the enhancement layer.

## Summary
- Title: feat(automation): task_overdue task_code filter and site/date placeholders (FR-10)
- Base branch: `main`, stacked on #3412 (merge #3412 first; the diff then shrinks to this layer)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 8203_task_overdue_task_code (mirror db/sql/8203_task_overdue_task_code.sql), patching the 8202 params check and daily run in place, idempotent, refusing to run before 8202
- Removed: the duplicate kind definition of the original #1249 (migration 1158) — not carried, not landed
- Contract (`contracts/openapi.yaml`): history line 0.15.8203 and the params description; no route or key change
- Strings: en and ar changed (paired)

## What it adds
- Param `task_code?`: only tasks of this one task code fire; must be a known task code; empty means every code.
- Placeholders `{{site}}` (site code and name) and `{{date}}` (planned date), beside `{{task}}`, `{{region}}`, `{{days}}` from 8202.
- Settings form field for the task code (en/ar), catalogue and mock params updated.
- Firing states, repeat steps, audience, holders, journal and link stay exactly as 8202 defines them. Notifications only; no grant, RLS or permission change.

## Tests added
- task_code filters to one task code and {{site}}/{{date}} render (8203, FR-10) (`apps/api/test/alert-rule-task-overdue.test.ts`)
- task_overdue also asks for an optional task code and keeps it on edit (FR-10, 8203) (`apps/web/src/pages/settings/AlertRules.test.tsx`)

## Files (enhancement layer)
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/8203_task_overdue_task_code/migration.sql`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `contracts/openapi.yaml`
- `db/sql/8203_task_overdue_task_code.sql`
Tests:
- `apps/api/test/alert-rule-task-overdue.test.ts`
- `apps/web/src/pages/settings/AlertRules.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-automation-rules-task-overdue.md`
- `docs/customer/automation-centre.md`
- `docs/ops/automation-rules.md`
- `docs/plans/2026-12-04-pr-1249-feat-automation-task-overdue-alert-rule-.md`
- `docs/plans/specs/pr-1249-feat-automation-task-overdue-alert-rule-.md`
