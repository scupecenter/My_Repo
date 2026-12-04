# feat(jobs): one shared scheduler engine (ENG-25), default OFF

Spec note for PR #1947, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(jobs): one shared scheduler engine (ENG-25), default OFF
- Base branch: `main`
- Size: 35 files changed, 995 insertions(+), 214 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3060_job_engine.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /job-engine (`apps/api/src/jobs/job-registry.controller.ts`)

## Contract paths added
- /settings/job-engine

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (4): job_engine_title, job_engine_turn_on, job_engine_turn_off, job_engine_sub
- ar (4): job_engine_title, job_engine_turn_on, job_engine_turn_off, job_engine_sub

## Tests added
- job engine (3060) (`apps/api/test/eng25-job-engine.test.ts`)
- is OFF by default and every timer is listed in the registry, default ON (`apps/api/test/eng25-job-engine.test.ts`)
- the setting changes only through its door: the settings admin, a reason, the version, audited (`apps/api/test/eng25-job-engine.test.ts`)
- the registry still switches a timer off, and job_enabled reads it (`apps/api/test/eng25-job-engine.test.ts`)
- JobEngineService (`apps/api/test/job-engine.test.ts`)
- OFF: runs the handler as before, with no lock and no run row (`apps/api/test/job-engine.test.ts`)
- an unreadable switch counts as OFF (`apps/api/test/job-engine.test.ts`)
- ON: takes the lock, writes the run row and runs the handler (`apps/api/test/job-engine.test.ts`)
- ON with the registry switch off: skips the tick (`apps/api/test/job-engine.test.ts`)
- ON with the lock held elsewhere: skips the tick (`apps/api/test/job-engine.test.ts`)
- perInstance takes no lock; ownRun writes no extra run row (`apps/api/test/job-engine.test.ts`)
- ON: a failing handler is recorded and never thrown (`apps/api/test/job-engine.test.ts`)
- every(): fires on its cadence and after its start-up delay; destroy stops it (`apps/api/test/job-engine.test.ts`)
- chain(): runs at the instant next() gives, then arms the next one (`apps/api/test/job-engine.test.ts`)
- rearm(): an admin hour change drops the old timer and reads next() again (2772) (`apps/api/test/job-engine.test.ts`)
- shows the shared job engine switch, off by default, and turns it on and off with a reason (ENG-25) (`apps/web/src/pages/logs/logs.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3060_job_engine/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/document-text.service.ts`
- `apps/api/src/documents/storage-jobs.service.ts`
- `apps/api/src/exports/export-schedules.service.ts`
- `apps/api/src/integrations/outbound.service.ts`
- `apps/api/src/jobs/job-engine.service.ts`
- `apps/api/src/jobs/job-registry.controller.ts`
- `apps/api/src/jobs/job-registry.service.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/logs/integrity.service.ts`
- `apps/api/src/logs/job-runs.service.ts`
- `apps/api/src/mail/mail.service.ts`
- `apps/api/src/ops/ops-limits.service.ts`
- `apps/api/src/push/push.service.ts`
- `apps/api/src/settings/data-reset.service.ts`
- `apps/api/src/templates/import-jobs.service.ts`
- `apps/web/src/api/jobRegistry.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.logsWeb.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `contracts/openapi.yaml`
- `db/sql/3060_job_engine.sql`
Tests:
- `apps/api/test/eng25-job-engine.test.ts`
- `apps/api/test/job-engine.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-job-engine.md`
- `docs/customer/job-engine.md`
- `docs/spec/job-engine.md`
- `docs/spec/job-scheduler-audit.md`
