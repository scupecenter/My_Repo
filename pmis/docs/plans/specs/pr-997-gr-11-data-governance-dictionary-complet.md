# GR-11: data governance (dictionary, completeness, stale sites)

Spec note for PR #997, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: GR-11: data governance (dictionary, completeness, stale sites)
- Base branch: `main`
- Migration: 1064_data_governance 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/data-quality/data-quality.controller.ts`
- `apps/api/src/data-quality/data-quality.service.ts`
Web:
- `apps/web/src/api/dataQuality.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
## Tests
- `apps/api/test/data-quality.test.ts`
- `apps/api/test/gr11-data-governance.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-gr11-data-governance.md`
