# feat(web): PageHeader batch 1 (unification decision 4)

Spec note for PR #1087, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): PageHeader batch 1 (unification decision 4)
- Base branch: `main`
- Size: 12 files changed, 83 insertions(+), 8 deletions(-)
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
- PageHeader batch 1 (`apps/web/src/components/pageHeader.batch1.test.tsx`)
- renders title, subtitle and the help bubble (`apps/web/src/components/pageHeader.batch1.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Absence.tsx`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Groups.tsx`
- `apps/web/src/pages/Profiles.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
Tests:
- `apps/web/src/components/pageHeader.batch1.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pageheader-batch-1.md`
