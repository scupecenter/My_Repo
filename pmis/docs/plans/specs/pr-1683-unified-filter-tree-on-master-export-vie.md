# Unified filter tree on Master export views (FR-9 follow-up, 0.15.1492)

Spec note for PR #1683, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Unified filter tree on Master export views (FR-9 follow-up, 0.15.1492)
- Base branch: `main`
- Size: 8 files changed, 69 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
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
- a view schedule keeps the unified filter tree (0.15.1492), and a malformed tree is refused (`apps/api/test/export-schedules.test.ts`)
- 0.15.1492: a view export takes the unified filter tree as `filter` and compiles it through the list of the source (`apps/api/test/master-export.test.ts`)
- 0.15.1492: a bad filter tree fails the export with the list\ (`apps/api/test/master-export.test.ts`)

## Files
Code:
- `apps/api/src/exports/export-schedules.service.ts`
- `apps/api/src/exports/master-export.service.ts`
- `apps/web/src/api/schema.d.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/export-schedules.test.ts`
- `apps/api/test/master-export.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-fr9-export-filter.md`
