# feat(web): Data hub tabs: Templates, Master import and Column mapping 

Spec note for PR #1095, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): Data hub tabs: Templates, Master import and Column mapping 
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/DataHubTabs.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/TemplateQuickBar.tsx`
- `apps/web/src/components/navDataHub.test.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/DataHub.tsx`
- `apps/web/src/pages/DataHubMapping.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/Templates.tsx`
## Tests
- `apps/web/src/components/navDataHub.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/settings/settingsHub.test.tsx`
- `apps/web/src/pages/templatesStreams.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-data-hub-tabs.md`
