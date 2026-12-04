# feat(registers): undo the last change of one field from the audit log (R3-7)

Spec note for PR #1127, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(registers): undo the last change of one field from the audit log (R3-7)
- Base branch: `main`
- Size: 46 files changed, 2074 insertions(+), 31 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0973_field_undo.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /companies/:id/documents/:doc_id/field-changes (`apps/api/src/contractors/company-records.controller.ts`)
- POST /companies/:id/documents/:doc_id/fields/:code/undo (`apps/api/src/contractors/company-records.controller.ts`)
- GET /:key/field-changes (`apps/api/src/registers/registers.controller.ts`)
- GET /:key/records/:id/field-changes (`apps/api/src/registers/registers.controller.ts`)
- POST /:key/records/:id/fields/:code/undo (`apps/api/src/registers/registers.controller.ts`)
- GET /field-undo (`apps/api/src/settings/field-undo-settings.controller.ts`)
- PUT /field-undo (`apps/api/src/settings/field-undo-settings.controller.ts`)
- GET /:id/field-changes (`apps/api/src/sites/sites.controller.ts`)
- POST /:id/fields/:code/undo (`apps/api/src/sites/sites.controller.ts`)
- GET /tasks/:id/field-changes (`apps/api/src/workflow/tasks.controller.ts`)
- POST /tasks/:id/fields/:code/undo (`apps/api/src/workflow/tasks.controller.ts`)

## Contract paths added
- /sites/{site_id}/field-changes
- /sites/{site_id}/fields/{code}/undo
- /tasks/{task_id}/field-changes
- /tasks/{task_id}/fields/{code}/undo
- /companies/{id}/documents/{doc_id}/field-changes
- /companies/{id}/documents/{doc_id}/fields/{code}/undo
- /settings/field-undo
- /registers/{register_key}/field-changes
- /registers/{register_key}/records/{record_id}/field-changes
- /registers/{register_key}/records/{record_id}/fields/{code}/undo

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited

## Strings added (key names)
- en (7): button, hint, done, settings_title, settings_note, settings_max, settings_confirm
- ar (7): button, hint, done, settings_title, settings_note, settings_max, settings_confirm

## Tests added
- R3-7 step 4: undo one field of a company document (`apps/api/test/company-records.test.ts`)
- reads the change inside the window and puts the old value back through the normal document save (`apps/api/test/company-records.test.ts`)
- Undo last change of one company document field (`apps/web/src/components/companyDocFieldUndo.test.tsx`)
- a saved change shows the button on the row, and the button puts the old value back (`apps/web/src/components/companyDocFieldUndo.test.tsx`)
- R3-7 step 2: a direct yes/no field can be undone once, then the button is gone (`apps/web/src/pages/docsRegistersSnags.test.tsx`)
- Undo last change of one field (`apps/web/src/pages/registerFieldUndo.test.tsx`)
- a saved change shows the button on that field only, and the button puts the old value back (`apps/web/src/pages/registerFieldUndo.test.tsx`)
- R3-7 step 3: a saved date can be undone once, then the button is gone (`apps/web/src/pages/tables.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0973_field_undo/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/contractors/company-records.controller.ts`
- `apps/api/src/contractors/company-records.service.ts`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/settings/field-undo-settings.controller.ts`
- `apps/api/src/settings/field-undo-settings.service.ts`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/api/src/workflow/tasks.controller.ts`
- `apps/api/src/workflow/workflow.service.ts`
- `apps/web/src/api/companies.ts`
- `apps/web/src/api/qc.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterGrid.tsx`
- `apps/web/src/components/SiteFields.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.companies.ts`
- `apps/web/src/mocks/handlers.qc.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.sites.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/FieldUndoCard.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/0973_field_undo.sql`
Tests:
- `apps/api/test/company-records.test.ts`
- `apps/web/src/components/companyDocFieldUndo.test.tsx`
- `apps/web/src/pages/docsRegistersSnags.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerFieldUndo.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-field-undo.md`
