# test: runtime RLS coverage inventory (S-13c)

Spec note for PR #1704, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: test: runtime RLS coverage inventory (S-13c)
- Base branch: `main`
- Size: 4 files changed, 79 insertions(+)
- Class: No runtime change beyond strings and docs.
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
- RLS coverage, runtime inventory (S-13c) (`apps/api/test/rls-runtime-guard.test.ts`)
- every public table has row-level security on, or is allow-listed with a reason (`apps/api/test/rls-runtime-guard.test.ts`)
- every allow-list entry names a table that exists and has no row-level security (`apps/api/test/rls-runtime-guard.test.ts`)

## Files
Code:
- `HANDOVER.md`
Tests:
- `apps/api/test/rls-runtime-guard.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-rls-runtime-guard.md`
- `docs/spec/rls-runtime-guard.md`
