# feat(templates): shared record templates (ENG-9b)

Spec note for PR #1545, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(templates): shared record templates (ENG-9b)
- Base branch: `main`
- Size: 21 files changed, 854 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021323_shared_record_templates.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /shared (`apps/api/src/record-templates/record-templates.controller.ts`)
- POST /shared (`apps/api/src/record-templates/record-templates.controller.ts`)
- POST /shared/:id/archive (`apps/api/src/record-templates/record-templates.controller.ts`)

## Contract paths added
- /record-templates/shared
- /record-templates/shared/{id}/archive

## Schema models added
- none

## Settings keys referenced
- ui.st_title
- ui.st_note
- ui.st_enabled_hint
- ui.st_enabled

## Strings added (key names)
- en (14): exists, shared, share_as, share_hint, reason, share_save, shared_saved, shared_hidden, hide_shared, hide_hint, st_title, st_note, st_enabled, st_enabled_hint
- ar (14): exists, shared, share_as, share_hint, reason, share_save, shared_saved, shared_hidden, hide_shared, hide_hint, st_title, st_note, st_enabled, st_enabled_hint

## Tests added
- shared record templates (`apps/api/test/ui-features.test.ts`)
- are off by default, need admin.settings and a reason to change, and only people who can read the register see them once the switch is on (`apps/api/test/ui-features.test.ts`)
- shared record templates (ENG-9b, mock API) (`apps/web/src/components/recordTemplates.test.tsx`)
- stay off by default, an administrator saves and hides one with a reason, everyone reads it once on (`apps/web/src/components/recordTemplates.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021323_shared_record_templates/migration.sql`
- `apps/api/src/record-templates/record-templates.controller.ts`
- `apps/api/src/record-templates/record-templates.service.ts`
- `apps/web/src/api/recordTemplates.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RecordTemplateBar.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.recordTemplates.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021323_shared_record_templates.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/recordTemplates.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-shared-record-templates.md`
- `docs/spec/shared-record-templates.md`
