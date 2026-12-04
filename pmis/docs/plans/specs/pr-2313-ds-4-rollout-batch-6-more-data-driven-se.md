# DS-4 rollout batch 6:  more data-driven selects to Combobox

Spec note for PR #2313, written in the verification pass from the diff against its base branch (feat/ds4-rollout-p4c). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-4 rollout batch 6:  more data-driven selects to Combobox
- Base branch: `feat/ds4-rollout-p4c`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/DocumentsGrid.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/components/LabelPicker.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
## Tests
- `apps/web/e2e/field-capture.spec.ts`
- `apps/web/e2e/messages.spec.ts`
- `apps/web/src/pages/dashboard.test.tsx`
- `apps/web/src/pages/dashboardCompareAll.test.tsx`
- `apps/web/src/pages/dashboardComparePlaces.test.tsx`
- `apps/web/src/pages/docsRegistersSnags.test.tsx`
- `apps/web/src/pages/labels.test.tsx`
- `apps/web/src/pages/logs/systemLog.test.tsx`
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-ds4-rollout-batch6.md`
