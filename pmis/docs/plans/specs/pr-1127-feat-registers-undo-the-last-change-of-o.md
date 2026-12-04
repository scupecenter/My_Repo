# feat(registers): undo the last change of one field from the audit log 

Spec note for PR #1127, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(registers): undo the last change of one field from the audit log 
- Base branch: `main`
- Migration: 0973_field_undo 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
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
Web:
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
## Tests
- `apps/api/test/company-records.test.ts`
- `apps/web/src/components/companyDocFieldUndo.test.tsx`
- `apps/web/src/pages/docsRegistersSnags.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerFieldUndo.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-02-field-undo.md`
