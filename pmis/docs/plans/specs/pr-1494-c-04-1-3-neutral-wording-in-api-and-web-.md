# C-04 (1/3): neutral wording in API and web code comments

Spec note for PR #1494, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: C-04 (1/3): neutral wording in API and web code comments
- Base branch: `main`
- Size: 47 files changed, 82 insertions(+), 57 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `apps/api/prisma/schema.prisma`
- `apps/api/src/assignments/assignments.service.ts`
- `apps/api/src/auth/auth.service.ts`
- `apps/api/src/config/config.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/documents/rules.ts`
- `apps/api/src/documents/storage.service.ts`
- `apps/api/src/exports/master-export.service.ts`
- `apps/api/src/mail/mail.controller.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/master-import/register-maps/as_built.csv`
- `apps/api/src/master-import/register-maps/index.csv`
- `apps/api/src/master-import/register-maps/rf_design.csv`
- `apps/api/src/master-import/register-sheets.ts`
- `apps/api/src/templates/import.service.ts`
- `apps/api/src/templates/templates.service.ts`
- `apps/api/src/users/users.service.ts`
- `apps/web/public/sw.js`
- `apps/web/src/api/masterImport.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/TemplateUploadDialog.tsx`
- `apps/web/src/components/UploadResult.tsx`
- `apps/web/src/lib/echarts.ts`
- `apps/web/src/lib/libya.ts`
- `apps/web/src/lib/siteMap.ts`
- `apps/web/src/lib/weekCycle.ts`
- `apps/web/src/mocks/adminData.ts`
- `apps/web/src/mocks/dashboardData.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.masterImport.ts`
- `apps/web/src/mocks/sites.ts`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/styles/tokens.css`
- `design/tokens.css`
Tests:
- `apps/api/test/dashboard.test.ts`
- `apps/api/test/documents.test.ts`
- `apps/api/test/master-create-sites.test.ts`
- `apps/api/test/master-import.test.ts`
- `apps/api/test/templates-master.test.ts`
- `apps/api/test/templates-p3.test.ts`
- `apps/api/test/upload-async.test.ts`
- `apps/web/src/pages/masterCreateSites.test.tsx`
- `apps/web/src/pages/warehouseP7.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-c04-neutral-comments-apps.md`
