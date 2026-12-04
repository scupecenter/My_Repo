# Job safety on System Health, job_missed notice, retry of failed webhoo

Spec note for PR #1061, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Job safety on System Health, job_missed notice, retry of failed webhoo
- Base branch: `main`
- Migration: 1146_job_safety_notice_path 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/integrations/outbound.controller.ts`
- `apps/api/src/integrations/outbound.service.ts`
- `apps/api/src/logs/job-runs.service.ts`
- `apps/api/src/logs/logs.controller.ts`
- `apps/api/src/logs/logs.service.ts`
Web:
- `apps/web/src/api/logs.ts`
- `apps/web/src/api/outbound.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
## Tests
- `apps/api/test/job-safety-notice-path.test.ts`
- `apps/api/test/settings-screens-api.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-job-safety-notice-path.md`
- `docs/ops/job-safety-notice-path.md`
