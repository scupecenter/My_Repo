# ui: dialog batch 2 on FormDialog (Matrix, Issue map, SLA tasks, Dashboard share)

Spec note for PR #1119, extracted from the diff against its base branch (`feat/ui-formdialog-1`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ui: dialog batch 2 on FormDialog (Matrix, Issue map, SLA tasks, Dashboard share)
- Base branch: `feat/ui-formdialog-1`
- Size: 12 files changed, 66 insertions(+), 75 deletions(-)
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
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/pages/slaTasks.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-dialog-b2.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/specs/formdialog-batch-2.md`
