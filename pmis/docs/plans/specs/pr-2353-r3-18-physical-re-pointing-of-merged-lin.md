# R3-18: physical re-pointing of merged links (1662)

Spec note for PR #2353, written in the verification pass from the diff against its base branch (feat/lh3-merge-follow). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R3-18: physical re-pointing of merged links (1662)
- Base branch: `feat/lh3-merge-follow`
- Migration: 1254_link_repoint 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/registers/register-links.controller.ts`
- `apps/api/src/registers/register-links.service.ts`
Web:
- `apps/web/src/api/registerLinks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/settings/LinkRepointCard.test.tsx`
- `apps/web/src/pages/settings/LinkRepointCard.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
## Tests
- `apps/api/test/register-links.test.ts`
- `apps/web/src/pages/settings/LinkRepointCard.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-lh3-repoint.md`
- `docs/ops/data-reset.md`
