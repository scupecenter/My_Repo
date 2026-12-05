# R3-15: Print / Save as PDF on the data-list pages

Spec note for PR #1759, extracted from the diff against its base branch (`feat/print-warehouse-approvals`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-15: Print / Save as PDF on the data-list pages
- Base branch: `feat/print-warehouse-approvals`
- Size: 32 files changed, 105 insertions(+), 14 deletions(-)
- Class: Behavior-changing: touches apps/web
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
- Print / Save as PDF on the data-list pages (`apps/web/src/pages/printDataLists.test.tsx`)
- ${name} has Print in the More menu and prints (`apps/web/src/pages/printDataLists.test.tsx`)

## Files
Code:
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/PrintAction.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/CompaniesOnboarding.tsx`
- `apps/web/src/pages/ContractorsReports.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/ManualItems.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/Profiles.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/AuditLog.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
Tests:
- `apps/web/src/pages/printDataLists.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-print-data-lists.md`
- `docs/ops/print-and-pdf.md`
