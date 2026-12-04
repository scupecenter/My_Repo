# FINAL-S5 part 3: approval limits per role and amount (migration 1420, API)

Spec note for PR #1480, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-S5 part 3: approval limits per role and amount (migration 1420, API)
- Base branch: `main`
- Size: 22 files changed, 803 insertions(+), 66 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1420_approval_limits.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /approvals/limits (`apps/api/src/settings/approval-limits.controller.ts`)
- PUT /approvals/limits (`apps/api/src/settings/approval-limits.controller.ts`)

## Contract paths added
- /settings/approvals/limits

## Schema models added
- none

## Settings keys referenced
- common.remove
- common.save
- settings.audited

## Strings added (key names)
- en (12): section_workflow_approval-limits, title, note, empty, register, role, level, level_n, max, field, add, confirm_note
- ar (12): section_workflow_approval-limits, title, note, empty, register, role, level, level_n, max, field, add, confirm_note

## Tests added
- Approval limits per role and amount (`apps/api/test/approval-limits.test.ts`)
- with no row nothing changes: the approval above any amount passes (`apps/api/test/approval-limits.test.ts`)
- refuses an approval above the limit of the actor role, and says the limit; the record stays (`apps/api/test/approval-limits.test.ts`)
- passes at or below the limit, and for an actor who does not hold the role (`apps/api/test/approval-limits.test.ts`)
- the setting is read by a signed-in user, written only by a System Admin with a reason and If-Match, and validated (`apps/api/test/approval-limits.test.ts`)
- approval limits: empty by default, validated, saved with step-up, read by everyone, written by a System Admin only (`apps/web/src/pages/settingsScreens.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1420_approval_limits/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/settings/approval-limits.controller.ts`
- `apps/api/src/settings/approval-limits.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/settings/ApprovalLimits.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1420_approval_limits.sql`
Tests:
- `apps/api/test/approval-limits.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settingsScreens.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-approval-limits.md`
- `docs/reference/relations-map.md`
