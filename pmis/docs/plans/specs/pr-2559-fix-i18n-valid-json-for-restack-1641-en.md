# fix(i18n): valid JSON for restack/1641 (en.json/ar.json)

Spec note for PR #2559, written in the verification pass from the diff against its base branch (restack/1641). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(i18n): valid JSON for restack/1641 (en.json/ar.json)
- Base branch: `restack/1641`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
- `apps/api/src/registers/registers.service.ts`
Web:
- `apps/web/src/components/navLayout.test.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-i18n-json-fix-1641.md`
