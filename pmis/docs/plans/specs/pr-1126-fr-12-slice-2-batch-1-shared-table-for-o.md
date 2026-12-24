# FR-12 slice 2 batch 1: shared table for Online sessions and Departments

Spec note for PR #1126, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 1: shared table for Online sessions and Departments
- Base branch: `main`
- Size: 6 files changed, 79 insertions(+), 42 deletions(-)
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
- Departments on the shared table (`apps/web/src/pages/Departments.test.tsx`)
- shows one row per department in the table body (`apps/web/src/pages/Departments.test.tsx`)
- shows the empty state when there are none (`apps/web/src/pages/Departments.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
Tests:
- `apps/web/src/pages/Departments.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-s2-b1.md`
- `docs/specs/fr12-tablekit-batch-1.md`
