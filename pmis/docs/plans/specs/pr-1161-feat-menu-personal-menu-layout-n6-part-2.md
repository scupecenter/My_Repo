# feat(menu): personal menu layout (N6 part 2, 0995)

Spec note for PR #1161, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(menu): personal menu layout (N6 part 2, 0995)
- Base branch: `main`
- Migration: 0995_sidebar_layout 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/ui-prefs.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/lib/sidebarPrefs.test.ts`
- `apps/web/src/lib/sidebarPrefs.ts`
- `apps/web/src/pages/Profile.tsx`
## Tests
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/lib/sidebarPrefs.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1161.md`
