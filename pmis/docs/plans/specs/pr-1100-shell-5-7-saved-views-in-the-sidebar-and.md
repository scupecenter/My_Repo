# Shell 5/7: saved views in the sidebar and palette (stacked on #1099)

Spec note for PR #1100, written in the verification pass from the diff against its base branch (feat/shell-palette). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Shell 5/7: saved views in the sidebar and palette (stacked on #1099)
- Base branch: `feat/shell-palette`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SidebarViews.tsx`
- `apps/web/src/components/savedViewsShell.test.tsx`
- `apps/web/src/pages/dashboardPins.tsx`
## Tests
- `apps/web/src/components/savedViewsShell.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1100.md`
- `docs/customer/shell-and-menus.md`
