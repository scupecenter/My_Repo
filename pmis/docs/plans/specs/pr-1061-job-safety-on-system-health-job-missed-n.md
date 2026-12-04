# Job safety on System Health, job_missed notice, retry of failed webhooks (migration 1146)

Spec note for PR #1061, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Job safety on System Health, job_missed notice, retry of failed webhooks (migration 1146)
- Base branch: `main`
- Size: 27 files changed, 667 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1146_job_safety_notice_path.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /deliveries/retry-failed (`apps/api/src/integrations/outbound.controller.ts`)
- POST /deliveries/:id/retry (`apps/api/src/integrations/outbound.controller.ts`)
- GET /admin/job-health (`apps/api/src/logs/logs.controller.ts`)

## Contract paths added
- /admin/job-health
- /settings/integrations/outbound/deliveries/retry-failed
- /settings/integrations/outbound/deliveries/{id}/retry

## Schema models added
- none

## Settings keys referenced
- outbound.retried
- outbound.retry_all
- outbound.retry
- health.safety
- health.safety_note
- health.last_run
- health.due_by

## Strings added (key names)
- en (12): retry, retry_all, retried, safety, safety_note, last_run, due_by, j_daily, j_notification_policy, st_on_time, st_missed, st_never
- ar (12): retry, retry_all, retried, safety, safety_note, last_run, due_by, j_daily, j_notification_policy, st_on_time, st_missed, st_never

## Tests added
- job safety and the notice path (`apps/api/test/job-safety-notice-path.test.ts`)
- the policy catalogue knows job_missed (system, System Admins only, not mandatory) (`apps/api/test/job-safety-notice-path.test.ts`)
- job_health_rows lists the daily job and the hourly tick with the grace of the setting (`apps/api/test/job-safety-notice-path.test.ts`)
- the setting jobs.health exists with an on switch (`apps/api/test/job-safety-notice-path.test.ts`)
- job_missed_check and outbound_retry run and answer a count (`apps/api/test/job-safety-notice-path.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1146_job_safety_notice_path/migration.sql`
- `apps/api/src/integrations/outbound.controller.ts`
- `apps/api/src/integrations/outbound.service.ts`
- `apps/api/src/logs/job-runs.service.ts`
- `apps/api/src/logs/logs.controller.ts`
- `apps/api/src/logs/logs.service.ts`
- `apps/web/src/api/logs.ts`
- `apps/web/src/api/outbound.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.logs.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
- `contracts/openapi.yaml`
- `db/sql/1146_job_safety_notice_path.sql`
Tests:
- `apps/api/test/job-safety-notice-path.test.ts`
- `apps/api/test/settings-screens-api.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-job-safety-notice-path.md`
- `docs/ops/job-safety-notice-path.md`
