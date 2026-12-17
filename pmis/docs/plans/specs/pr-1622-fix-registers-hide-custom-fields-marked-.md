# fix(registers): hide custom fields marked hidden from register reads

Spec note for PR #1622, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(registers): hide custom fields marked hidden from register reads
- Base branch: `main`
- Size: 11 files changed (prepared on main 0b9d15be653d in wave12 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/api, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- drops a field marked hidden for the reader role, keeps read and edit fields, and shows everything to a System Admin (`apps/api/test/register-hidden-custom.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/registers/hidden-custom.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/templates/templates.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/register-hidden-custom.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-register-hidden-custom.md`
