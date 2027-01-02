# Restore R3-9: duplicate a register record with options, duplicate a site (closed #1150)

Spec note for PR #2763, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Restore R3-9: duplicate a register record with options, duplicate a site (closed #1150)
- Base branch: `main`
- Migration: 202701021252_record_duplicate 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/settings/record-duplicate-settings.controller.ts`
- `apps/api/src/settings/record-duplicate-settings.service.ts`
Web:
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/DuplicateDialog.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerDuplicate.test.tsx`
## Tests
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerDuplicate.test.tsx`
- `apps/web/src/pages/siteDuplicate.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-r39-duplicate-site.md`
