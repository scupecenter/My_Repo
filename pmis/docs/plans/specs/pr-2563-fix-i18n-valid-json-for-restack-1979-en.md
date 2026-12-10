# fix(i18n): valid JSON for restack/1979 (en.json/ar.json)

Spec note for PR #2563, written in the verification pass from the diff against its base branch (restack/1979). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(i18n): valid JSON for restack/1979 (en.json/ar.json)
- Base branch: `restack/1979`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/exports/master-layout.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/lib/registerForms.ts`
## Tests
- `apps/api/test/matrix.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-i18n-json-fix-1979.md`
