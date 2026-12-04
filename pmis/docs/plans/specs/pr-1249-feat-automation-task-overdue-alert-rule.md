# feat(automation): task_overdue alert rule kind (FR-10)

Spec note for PR #1249, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(automation): task_overdue alert rule kind (FR-10)
- Base branch: `main`
- Migration: 1158_alert_task_overdue 
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/alert-rules.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/settings/AlertRules.test.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
## Tests
- `apps/api/test/alert-rules-api.test.ts`
- `apps/api/test/alert-rules.test.ts`
- `apps/web/src/pages/settings/AlertRules.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-automation-rules-task-overdue.md`
- `docs/customer/README.md`
- `docs/ops/automation-rules.md`
