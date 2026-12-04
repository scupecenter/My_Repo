# FR-12 slice 3: table layouts kept on the server

Spec note for PR #1214, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: FR-12 slice 3: table layouts kept on the server
- Base branch: `main`
- Migration: 1166_user_screen_layouts 
- Contract (`contracts/openapi.yaml`): changed
- Strings: no change

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/layouts/screen-layouts.controller.ts`
- `apps/api/src/layouts/screen-layouts.schema.ts`
- `apps/api/src/layouts/screen-layouts.service.ts`
Web:
- `apps/web/src/api/layouts.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/lib/tablePrefs.test.ts`
- `apps/web/src/lib/tablePrefs.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/screen-layouts.test.ts`
- `apps/web/src/lib/tablePrefs.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-fr12-s3-layouts.md`
- `docs/ops/data-reset.md`
