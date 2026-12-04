# feat(import): learned mappings from the review queue (restore #952 DI-4)

Spec note for PR #2770, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(import): learned mappings from the review queue (restore #952 DI-4)
- Base branch: `main`
- Migration: 4158_learned_mappings 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/master-import/mapping.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/TemplateMapping.tsx`
## Tests
- `apps/api/test/intake-staging.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-04-di4-learned-mappings.md`
