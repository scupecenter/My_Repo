# feat(settings): branding image size joins files.limits (migration 4875)

Spec note for PR #2682, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(settings): branding image size joins files.limits (migration 4875)
- Base branch: `main`
- Migration: 4875_branding_image_limit 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/file-limits/file-limits.schema.ts`
- `apps/api/src/file-limits/file-limits.service.ts`
- `apps/api/src/file-limits/file-limits.ts`
- `apps/api/src/settings/login-page.controller.ts`
- `apps/api/src/settings/login-page.service.ts`
- `apps/api/src/settings/ui-identity.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/settings/FileLimitsSettings.test.tsx`
- `apps/web/src/pages/settings/FileLimitsSettings.tsx`
## Tests
- `apps/api/test/file-limits.test.ts`
- `apps/web/src/pages/settings/FileLimitsSettings.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-branding-image-limit.md`
