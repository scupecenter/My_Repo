# Shell 7: My Labels in the user menu

Spec note for PR #1105, extracted from the diff against its base branch (`feat/shell-record-breadcrumb`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Shell 7: My Labels in the user menu
- Base branch: `feat/shell-record-breadcrumb`
- Size: 25 files changed, 1661 insertions(+), 629 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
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
- en (467): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title
- ar (475): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title

## Tests added
- palette: recents and actions (shell 4) (`apps/web/src/components/paletteRecentsActions.test.tsx`)
- shows recent registers and the theme and language actions when nothing is typed, and the theme action switches the theme (`apps/web/src/components/paletteRecentsActions.test.tsx`)
- quick create lists the registers (shell 3) (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- orders recents first, then the catalogue order, and keeps only the registers the person can open (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- the + and the palette offer a New form of a register that opens its page (`apps/web/src/components/quickCreateRegisters.test.tsx`)
- record page breadcrumb (shell 6) (`apps/web/src/components/recordBreadcrumb.test.tsx`)
- has a crumb that goes back to the list with its filters (`apps/web/src/components/recordBreadcrumb.test.tsx`)
- saved views in the sidebar and the palette (shell 5) (`apps/web/src/components/savedViewsShell.test.tsx`)
- lists the pinned views, opening the screen with the view applied (`apps/web/src/components/savedViewsShell.test.tsx`)
- My Labels in the user menu (shell 7) (`apps/web/src/components/userMenuLabels.test.tsx`)
- opens the My labels page from the user menu (`apps/web/src/components/userMenuLabels.test.tsx`)
- list memory for the record breadcrumb (shell 6) (`apps/web/src/lib/listMemory.test.ts`)
- knows list screens and record pages (`apps/web/src/lib/listMemory.test.ts`)
- goes back to the list with the filters it had, and to the plain list when none were kept (`apps/web/src/lib/listMemory.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SidebarViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/listMemory.ts`
- `apps/web/src/lib/quickCreate.ts`
- `apps/web/src/pages/dashboardPins.tsx`
Tests:
- `apps/web/src/components/paletteRecentsActions.test.tsx`
- `apps/web/src/components/quickCreateRegisters.test.tsx`
- `apps/web/src/components/recordBreadcrumb.test.tsx`
- `apps/web/src/components/savedViewsShell.test.tsx`
- `apps/web/src/components/userMenuLabels.test.tsx`
- `apps/web/src/lib/listMemory.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1100.md`
- `docs/changelog-fragments/2026-12-03-shell-palette.md`
- `docs/changelog-fragments/2026-12-03-shell6-breadcrumb.md`
- `docs/changelog-fragments/2026-12-03-shell7-my-labels.md`
- `docs/customer/shell-and-menus.md`
