# ENG-27: one shared comment engine (switch off by default)

Spec note for PR #1941, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-27: one shared comment engine (switch off by default)
- Base branch: `main`
- Size: 24 files changed, 771 insertions(+), 57 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3120_comment_engine_switch.sql, 3121_comment_engine.sql, 3122_comment_system_note.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.ce_title
- ui.ce_note
- ui.ce_enabled

## Strings added (key names)
- en (3): ce_title, ce_note, ce_enabled
- ar (3): ce_title, ce_note, ce_enabled

## Tests added
- shared comment engine (3121) (`apps/api/test/comment-engine.test.ts`)
- is off by default and the shared body gives the same result as the two legacy doors (`apps/api/test/comment-engine.test.ts`)
- ENG-27: the shared comment engine in Settings > Interface (`apps/web/src/pages/commentEngineSettings.test.tsx`)
- is off by default and saves with a reason (`apps/web/src/pages/commentEngineSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3120_comment_engine_switch/migration.sql`
- `apps/api/prisma/migrations/3121_comment_engine/migration.sql`
- `apps/api/prisma/migrations/3122_comment_system_note/migration.sql`
- `apps/api/src/comments/comment-engine.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/workflow/workflow.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3120_comment_engine_switch.sql`
- `db/sql/3121_comment_engine.sql`
- `db/sql/3122_comment_system_note.sql`
Tests:
- `apps/api/test/comment-engine.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/commentEngineSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-comment-engine.md`
- `docs/reference/relations-map.md`
- `docs/specs/eng27-comment-engine.md`
