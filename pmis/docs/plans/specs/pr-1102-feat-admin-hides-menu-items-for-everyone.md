# feat: admin hides menu items for everyone (0994, N6 part 1)

Spec note for PR #1102, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: admin hides menu items for everyone (0994, N6 part 1)
- Base branch: `main`
- Migration: 0994_menu_defaults 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/NavLayoutEditor.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/lib/orgHidden.test.ts`
- `apps/web/src/lib/sidebarPrefs.ts`
- `apps/web/src/pages/MenuGroup.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/lib/orgHidden.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1102.md`
