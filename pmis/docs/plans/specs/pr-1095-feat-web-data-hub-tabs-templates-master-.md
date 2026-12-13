# feat(web): Data hub tabs: Templates, Master import and Column mapping (decision 4)

Spec note for PR #1095, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): Data hub tabs: Templates, Master import and Column mapping (decision 4)
- Base branch: `main`
- Size: 21 files changed, 149 insertions(+), 26 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): tab_overview
- ar (1): tab_overview

## Tests added
- Data hub menu highlight (FINAL-N2b) (`apps/web/src/components/navDataHub.test.ts`)
- a template batch page keeps Data hub highlighted (`apps/web/src/components/navDataHub.test.ts`)
- keeps template mapping open for the templates right: a user with Templates but no Settings entry still reaches the mapping (Data hub > Column mapping, the same panel as Settings > Data > Mapping) from the old address (`apps/web/src/pages/settings/settingsHub.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/App.tsx`
- `apps/web/src/components/DataHubTabs.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/TemplateQuickBar.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/DataHub.tsx`
- `apps/web/src/pages/DataHubMapping.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/Templates.tsx`
Tests:
- `apps/web/src/components/navDataHub.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/settings/settingsHub.test.tsx`
- `apps/web/src/pages/templatesStreams.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-data-hub-tabs.md`
