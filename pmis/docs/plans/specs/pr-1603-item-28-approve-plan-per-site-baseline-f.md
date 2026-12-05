# Item 28: Approve plan per site (baseline freeze), migrations 1526-1527

Spec note for PR #1603, extracted from the diff against its base branch (`item28`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 28: Approve plan per site (baseline freeze), migrations 1526-1527
- Base branch: `item28`
- Size: 21 files changed, 463 insertions(+), 74 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1526_plan_approve_action.sql, 1527_site_plan_approve.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /:id/approve-plan (`apps/api/src/sites/sites.controller.ts`)

## Contract paths added
- /sites/{site_id}/approve-plan

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (6): approve, reapprove, approve_title, approved, approved_title, done
- ar (6): approve, reapprove, approve_title, approved, approved_title, done

## Tests added
- Approve plan (`apps/api/test/site-plan-approve.test.ts`)
- needs the approve_plan action (403 without it), and a planned date (422 without one) (`apps/api/test/site-plan-approve.test.ts`)
- freezes planned dates into baseline dates, stamps who and when, skips N/A tasks, and audits it (`apps/api/test/site-plan-approve.test.ts`)
- the site page: Approve plan (item 28 option 3) (`apps/web/src/pages/workflowLocks.test.tsx`)
- a System Admin approves the plan from the site page; a user without the action gets 403 (`apps/web/src/pages/workflowLocks.test.tsx`)
- has English and Arabic texts (`apps/web/src/pages/workflowLocks.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1526_plan_approve_action/migration.sql`
- `apps/api/prisma/migrations/1527_site_plan_approve/migration.sql`
- `apps/api/src/access/access.service.ts`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.workflowLocks.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Site.tsx`
- `contracts/openapi.yaml`
- `db/sql/1526_plan_approve_action.sql`
- `db/sql/1527_site_plan_approve.sql`
Tests:
- `apps/api/test/site-plan-approve.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/workflowLocks.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-approve-plan.md`
