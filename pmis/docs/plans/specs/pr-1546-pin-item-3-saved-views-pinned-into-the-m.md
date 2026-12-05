# Pin item 3: saved views pinned into the menu under their register

Spec note for PR #1546, extracted from the diff against its base branch (`feat/shell-saved-views`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Pin item 3: saved views pinned into the menu under their register
- Base branch: `feat/shell-saved-views`
- Size: 20 files changed, 393 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (10): saved_views, pinned_views, qc_register, recent, actions, action_dark, action_light, create, pin_nav, unpin_nav
- ar (10): saved_views, pinned_views, qc_register, recent, actions, action_dark, action_light, create, pin_nav, unpin_nav

## Tests added
- palette: recents and actions (shell 4) (`apps/web/src/components/paletteRecentsActions.test.tsx`)
- shows recent registers and the theme and language actions when nothing is typed, and the theme action switches the theme (`apps/web/src/components/paletteRecentsActions.test.tsx`)
- quick create lists the registers (shell 3) (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- orders recents first, then the catalogue order, and keeps only the registers the person can open (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- the + and the palette offer a New form of a register that opens its page (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- saved views in the sidebar and the palette (shell 5) (`apps/web/src/components/savedViewsShell.test.tsx`)
- lists the pinned views, opening the screen with the view applied (`apps/web/src/components/savedViewsShell.test.tsx`)
- Pinned saved views in the menu (pin item 3) (`apps/web/src/components/sidebarViewPins.test.tsx`)
- shows a pinned view under its register and drops a view that cannot be read (`apps/web/src/components/sidebarViewPins.test.tsx`)
- the menu pin of the views bar adds and removes the key of the profile pin list (`apps/web/src/components/sidebarViewPins.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/viewPins.ts`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SidebarViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/quickCreate.ts`
- `apps/web/src/pages/dashboardPins.tsx`
Tests:
- `apps/web/src/components/paletteRecentsActions.test.tsx`
- `apps/web/src/components/quickCreateRegisters.test.tsx`
- `apps/web/src/components/savedViewsShell.test.tsx`
- `apps/web/src/components/sidebarViewPins.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-pinned-views-in-menu.md`
- `docs/changelog-fragments/2026-12-03-pr-1100.md`
- `docs/changelog-fragments/2026-12-03-shell-palette.md`
- `docs/customer/shell-and-menus.md`
