# L-A3: search upgrades, scope prefix

Spec note for PR #1221, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: L-A3: search upgrades, scope prefix
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/search/search.service.ts`
Web:
- `apps/web/src/api/search.ts`
- `apps/web/src/api/searchScope.test.ts`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/CommandPaletteDirect.test.tsx`
## Tests
- `apps/api/test/search.test.ts`
- `apps/web/src/api/searchScope.test.ts`
- `apps/web/src/components/CommandPaletteDirect.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-search-scope.md`
- `docs/ops/search-scope.md`
