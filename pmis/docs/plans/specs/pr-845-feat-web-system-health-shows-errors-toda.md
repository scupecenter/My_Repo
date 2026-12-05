# feat(web): system health shows errors today and failed jobs

Spec note for PR #845, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): system health shows errors today and failed jobs
- Base branch: `main`
- Migration: 0914_admin_db_sizes 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/ops/db-sizes.controller.ts`
- `apps/api/src/ops/db-sizes.service.ts`
Web:
- `apps/web/src/api/health.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/pages/settings/SystemHealth.test.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
## Tests
- `apps/api/test/db-sizes.test.ts`
- `apps/web/src/pages/settings/SystemHealth.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-system-health-db-sizes.md`
