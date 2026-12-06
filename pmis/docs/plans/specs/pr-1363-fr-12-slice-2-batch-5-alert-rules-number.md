# FR-12 slice 2 batch 5: alert rules, numbering and calendar on the shared table

Spec note for PR #1363, extracted from the diff against its base branch (`feat/fr12-tablekit-4`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 5: alert rules, numbering and calendar on the shared table
- Base branch: `feat/fr12-tablekit-4`
- Size: 21 files changed, 295 insertions(+), 288 deletions(-)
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
- common.yes
- common.no
- common.edit
- cal.date
- cal.name
- cal.name_ar
- cal.name_en
- cal.inline_need_name
- cal.kind
- users.status
- cal.tentative
- cal.confirmed
- cal.confirm
- common.remove
- cal.empty
- seq.col_key
- seq.col_for
- seq.col_pattern
- seq.col_reset
- seq.col_next
- seq.col_preview
- seq.col_active
- wh.no
- wh.yes
- seq.empty

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- As-built items on the shared table (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)
- lists the items as table rows (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)
- Log screens on the shared table (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists job runs as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists deployments as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists the mail outbox as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists the activity report users as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- Settings screens on the shared table (`apps/web/src/pages/settings/settingsTable.test.tsx`)
- lists alert rules as table rows (`apps/web/src/pages/settings/settingsTable.test.tsx`)
- lists number sequences as table rows (`apps/web/src/pages/settings/settingsTable.test.tsx`)
- lists holidays as table rows (`apps/web/src/pages/settings/settingsTable.test.tsx`)

## Files
Code:
- `apps/web/src/components/ExportLog.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
Tests:
- `apps/web/src/pages/AsBuiltItems.table.test.tsx`
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/logs/logsTable.test.tsx`
- `apps/web/src/pages/logs/p9.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/settings/settingsTable.test.tsx`
- `apps/web/src/pages/templates.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-batch-5.md`
