# Secondary Users tables on the standard table (V-5 follow-up)

Spec note for PR #1033, extracted from the diff against its base branch (`feat/people-tables`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Secondary Users tables on the standard table (V-5 follow-up)
- Base branch: `feat/people-tables`
- Size: 12 files changed, 173 insertions(+), 111 deletions(-)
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
- people secondary tables (${c.locale}) (`apps/web/e2e/people-tables-2.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/Users.tsx`
Tests:
- `apps/web/e2e/people-tables-2.spec.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-people-tables-2.md`
- `docs/customer/README.md`
- `docs/customer/people-tables-2.md`
- `docs/reference/relations-map.md`
