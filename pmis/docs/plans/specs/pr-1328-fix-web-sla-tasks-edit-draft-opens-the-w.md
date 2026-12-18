# fix(web): SLA tasks 'Edit draft' opens the workflow editor, not a dead link

Spec note for PR #1328, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(web): SLA tasks 'Edit draft' opens the workflow editor, not a dead link
- Base branch: `main`
- Size: 3 files changed, 6 insertions(+), 2 deletions(-)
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
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
Tests:
- `apps/web/src/pages/slaTasks.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-sla-tasks-edit-link.md`
