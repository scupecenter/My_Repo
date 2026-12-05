# V-5: Users and Assignments on the standard table

Spec note for PR #1024, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: V-5: Users and Assignments on the standard table
- Base branch: `main`
- Size: 10 files changed, 110 insertions(+), 54 deletions(-)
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
- people tables (${c.locale}) (`apps/web/e2e/people-tables.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/Users.tsx`
Tests:
- `apps/web/e2e/people-tables.spec.ts`
- `apps/web/src/pages/invitations.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-people-tables.md`
- `docs/customer/README.md`
- `docs/customer/people-tables.md`
- `docs/reference/relations-map.md`
