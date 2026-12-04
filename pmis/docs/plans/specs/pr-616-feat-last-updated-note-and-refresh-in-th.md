# feat: last-updated note and refresh in the page header (item 3)

Spec note for PR #616, written in the verification pass from the diff against its base branch (feat/chart-png). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: last-updated note and refresh in the page header (item 3)
- Base branch: `feat/chart-png`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/LastUpdated.test.tsx`
- `apps/web/src/components/LastUpdated.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/lib/uiExtras.ts`
## Tests
- `apps/web/e2e/chart-png.spec.ts`
- `apps/web/e2e/last-updated.spec.ts`
- `apps/web/src/components/LastUpdated.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-last-updated.md`
- `docs/customer/display-extras.md`
