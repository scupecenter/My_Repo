# feat(di4): learned mappings from the review queue

Status (checked against main 2026-12-09): 10 of 10 points executed, 0 open.

## Done (verified 2026-12-09)

Spec note for PR #892, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(di4): learned mappings from the review queue
- Base branch: `main`
- Migration: 5061_learned_mappings 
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
- `docs/changelog-fragments/2026-11-29-di4-learned-mappings.md`
