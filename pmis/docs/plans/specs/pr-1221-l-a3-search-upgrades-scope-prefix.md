# L-A3: search upgrades, scope prefix

Spec note for PR #1221, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A3: search upgrades, scope prefix
- Base branch: `main`
- Size: 12 files changed, 274 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (3): direct, scope, comments
- ar (3): direct, scope, comments

## Tests added
- GET /search: L-A3 register filter, direct hit and comments group (`apps/api/test/search.test.ts`)
- limits the registers group to the one register named by register=, refuses a bad key (422), and skips the direct hit (`apps/api/test/search.test.ts`)
- opens the one record a text names exactly, inside the caller reach only (`apps/api/test/search.test.ts`)
- finds a task comment by its words for a caller with the right in that region, and hides it otherwise (`apps/api/test/search.test.ts`)
- parseSearchScope (L-A3) (`apps/web/src/api/searchScope.test.ts`)
- a group name before a colon limits the search to that group (`apps/web/src/api/searchScope.test.ts`)
- in:<register> limits the register groups to one register (`apps/web/src/api/searchScope.test.ts`)
- an unknown prefix, or in: without a text, is just text (`apps/web/src/api/searchScope.test.ts`)
- CommandPalette direct open (L-A3) (`apps/web/src/components/CommandPaletteDirect.test.tsx`)
- lists the exact record first and Enter opens it (`apps/web/src/components/CommandPaletteDirect.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/search/search.service.ts`
- `apps/web/src/api/search.ts`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/api/test/search.test.ts`
- `apps/web/src/api/searchScope.test.ts`
- `apps/web/src/components/CommandPaletteDirect.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-search-scope.md`
- `docs/ops/search-scope.md`
