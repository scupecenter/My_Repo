# feat(nav): Data reset and Recycle bin move to Administration (decision

Spec note for PR #1091, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(nav): Data reset and Recycle bin move to Administration (decision
- Base branch: `main`
- Migration: 0982_nav_reset_recycle_admin 
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/navItems.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/dataHub.test.tsx`
## Tests
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/dataHub.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-nav-admin-reset-recycle.md`
