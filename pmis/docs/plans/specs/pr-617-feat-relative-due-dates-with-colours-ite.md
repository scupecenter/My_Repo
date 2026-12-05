# feat: relative due dates with colours (item 4)

Spec note for PR #617, written in the verification pass from the diff against its base branch (feat/last-updated). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: relative due dates with colours (item 4)
- Base branch: `feat/last-updated`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/RelDue.test.tsx`
- `apps/web/src/components/RelDue.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/lib/relativeDue.ts`
- `apps/web/src/lib/uiExtras.ts`
## Tests
- `apps/web/e2e/relative-due.spec.ts`
- `apps/web/src/components/RelDue.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-relative-due.md`
- `docs/customer/display-extras.md`
