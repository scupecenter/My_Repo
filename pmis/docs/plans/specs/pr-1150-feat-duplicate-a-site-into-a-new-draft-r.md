# feat: duplicate a site into a new draft (R3-9 follow-up)

Spec note for PR #1150, written in the verification pass from the diff against its base branch (feat/e9-duplicate). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: duplicate a site into a new draft (R3-9 follow-up)
- Base branch: `feat/e9-duplicate`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/sites.ts`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/siteDuplicate.test.tsx`
## Tests
- `apps/web/src/pages/siteDuplicate.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-r39-duplicate-site.md`
