# SL-11 batch 22: 8 more tables to DataTable (72 to 64)

Spec note for PR #1322, extracted from the diff against its base branch (`feat/sl11-tables-21`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 22: 8 more tables to DataTable (72 to 64)
- Base branch: `feat/sl11-tables-21`
- Size: 9 files changed, 102 insertions(+), 133 deletions(-)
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
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/logs/AuditLog.tsx`
Tests:
- `apps/web/src/lib/tableMetric.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch-22.md`
