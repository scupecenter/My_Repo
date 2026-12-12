# ENG-22: one holder and permission engine (audit + design, build in progress)

Spec note for PR #1940, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-22: one holder and permission engine (audit + design, build in progress)
- Base branch: `main`
- Size: 25 files changed, 950 insertions(+), 35 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2970_holder_engine.sql, 2971_holder_wrappers.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings (`apps/api/src/workflow/holder-engine.controller.ts`)
- PUT /settings (`apps/api/src/workflow/holder-engine.controller.ts`)

## Contract paths added
- /workflow/holder-engine/settings

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (6): title, note, shared, shared_note, readonly, confirm
- ar (6): title, note, shared, shared_note, readonly, confirm

## Tests added
- holder engine (`apps/api/test/holder-engine.test.ts`)
- is off by default (`apps/api/test/holder-engine.test.ts`)
- the shared engine differs from the old body on no open task (`apps/api/test/holder-engine.test.ts`)
- the wrappers answer the same with the switch on and off (`apps/api/test/holder-engine.test.ts`)
- Settings > Workflow holder engine (`apps/web/src/pages/settings/HolderEngine.test.tsx`)
- is off by default and saves a change with a reason (`apps/web/src/pages/settings/HolderEngine.test.tsx`)
- is read only without the edit right (`apps/web/src/pages/settings/HolderEngine.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2970_holder_engine/migration.sql`
- `apps/api/prisma/migrations/2971_holder_wrappers/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/qc/snags.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/workflow/cell-assignees.ts`
- `apps/api/src/workflow/holder-engine.controller.ts`
- `apps/api/src/workflow/holder-engine.service.ts`
- `apps/api/src/workflow/task-view.service.ts`
- `apps/web/src/api/holderEngine.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/HolderEngineSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2970_holder_engine.sql`
- `db/sql/2971_holder_wrappers.sql`
Tests:
- `apps/api/test/holder-engine.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/HolderEngine.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-holder-engine.md`
- `docs/spec/holder-engine.md`
