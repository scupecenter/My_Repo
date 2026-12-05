# feat(eng23): approval engine

Spec note for PR #1948, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(eng23): approval engine
- Base branch: `main`
- Size: 23 files changed, 1443 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3000_approval_engine.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/approvals-engine/approval-engine.controller.ts`)
- PUT / (`apps/api/src/approvals-engine/approval-engine.controller.ts`)
- GET /decisions (`apps/api/src/approvals-engine/approval-engine.controller.ts`)

## Contract paths added
- /approval-engine
- /approval-engine/decisions

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (28): title, note, enabled, enabled_note, stages, stages_note, no_stages, area, register, register_ph, seq, name_en, name_ar, rule, any_one, all_members, add_stage, dup, readonly, confirm, record, all_areas, record_empty, when, decision
- ar (28): title, note, enabled, enabled_note, stages, stages_note, no_stages, area, register, register_ph, seq, name_en, name_ar, rule, any_one, all_members, add_stage, dup, readonly, confirm, record, all_areas, record_empty, when, decision

## Tests added
- approval engine (`apps/api/test/approval-engine.test.ts`)
- is off by default (`apps/api/test/approval-engine.test.ts`)
- every area table has the engine trigger (`apps/api/test/approval-engine.test.ts`)
- pmis_app cannot read or write the two tables directly (`apps/api/test/approval-engine.test.ts`)
- the writer validates the body and needs an administrator (`apps/api/test/approval-engine.test.ts`)
- approval engine settings (`apps/web/src/pages/settings/ApprovalEngine.test.tsx`)
- is off by default with no stages and an empty record (`apps/web/src/pages/settings/ApprovalEngine.test.tsx`)
- needs the version and a reason to save, then keeps the stages (`apps/web/src/pages/settings/ApprovalEngine.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3000_approval_engine/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/approvals-engine/approval-engine.controller.ts`
- `apps/api/src/approvals-engine/approval-engine.service.ts`
- `apps/web/src/api/approvalEngine.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/ApprovalEngineSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3000_approval_engine.sql`
Tests:
- `apps/api/test/approval-engine.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ApprovalEngine.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-eng23-approval-engine.md`
- `docs/customer/approval-engine.md`
- `docs/specs/eng23-approval-engine-audit.md`
- `docs/specs/eng23-approval-engine.md`
