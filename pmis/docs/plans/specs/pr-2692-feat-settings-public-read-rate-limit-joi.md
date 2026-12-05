# feat(settings): public read rate limit joins ops.limits (migration 4876) [stacked on #2682]

Spec note for PR #2692, written in the verification pass from the diff against its base branch (feat/files-limits-branding). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(settings): public read rate limit joins ops.limits (migration 4876) [stacked on #2682]
- Base branch: `feat/files-limits-branding`
- Migration: 4876_public_rate_limit 
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/ops/ops-limits.ts`
- `apps/api/src/settings/login-page.service.ts`
- `apps/api/src/settings/ui-identity.service.ts`
Web:
## Tests
## Docs
- `docs/changelog-fragments/2026-12-04-public-rate-limit.md`
