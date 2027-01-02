# feat(settings): product name in the browser tab title and the app manifest (0920, 0.15.920)

Spec note for PR #875, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(settings): product name in the browser tab title and the app manifest (0920, 0.15.920)
- Base branch: `main`
- Migration: 202701021719_product_name 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/ui-identity.controller.ts`
- `apps/api/src/settings/ui-identity.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/components/AuthShell.tsx`
- `apps/web/src/components/PageTitle.tsx`
- `apps/web/src/components/PrintSheet.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/lib/useProductName.ts`
- `apps/web/src/pages/Login.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/productName.test.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
## Tests
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/productName.test.tsx`
## Docs
