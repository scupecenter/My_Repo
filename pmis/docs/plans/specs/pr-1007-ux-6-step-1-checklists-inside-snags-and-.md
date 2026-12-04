# UX-6 step 1: checklists inside snags and register records (migration 1066)

Spec note for PR #1007, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-6 step 1: checklists inside snags and register records (migration 1066)
- Base branch: `main`
- Size: 25 files changed, 1220 insertions(+), 77 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1066_record_checklists.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/workflow/record-checklist.controller.ts`)
- POST / (`apps/api/src/workflow/record-checklist.controller.ts`)
- PATCH /:item_id (`apps/api/src/workflow/record-checklist.controller.ts`)
- DELETE /:item_id (`apps/api/src/workflow/record-checklist.controller.ts`)

## Contract paths added
- /checklists/{kind}/{entity_id}
- /checklists/{kind}/{entity_id}/{item_id}

## Schema models added
- none

## Settings keys referenced
- ui.checklists_title
- ui.checklists_note

## Strings added (key names)
- en (9): rollup, count, weight, weight_label, checklists_title, checklists_note, checklists_kind_task, checklists_kind_snag, checklists_kind_register_record
- ar (9): rollup, count, weight, weight_label, checklists_title, checklists_note, checklists_kind_task, checklists_kind_snag, checklists_kind_register_record

## Tests added
- UX-6 record checklist (`apps/api/test/record-checklist.test.ts`)
- the generic door and the task door see the same items; the roll-up is derived (`apps/api/test/record-checklist.test.ts`)
- a reader cannot write (403), a stranger gets 404, an unknown kind is 404 and a bad item is 422 (`apps/api/test/record-checklist.test.ts`)
- RecordChecklistPanel (`apps/web/src/components/RecordChecklist.test.tsx`)
- adds two items, ticks one and shows the derived percent (`apps/web/src/components/RecordChecklist.test.tsx`)
- a reader without the edit right sees the list but no add form (`apps/web/src/components/RecordChecklist.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1066_record_checklists/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/workflow/record-checklist.controller.ts`
- `apps/api/src/workflow/record-checklist.service.ts`
- `apps/web/src/api/recordChecklist.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RecordChecklist.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1066_record_checklists.sql`
Tests:
- `apps/api/test/record-checklist.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/RecordChecklist.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-ux6-record-checklists.md`
