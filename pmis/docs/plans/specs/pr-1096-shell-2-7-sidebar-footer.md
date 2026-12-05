# Shell 2/7: sidebar footer

Spec note for PR #1096, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Shell 2/7: sidebar footer
- Base branch: `main`
- Size: 10 files changed, 108 insertions(+)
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
- en (5): version, health, conn_online, conn_offline, conn_syncing
- ar (5): version, health, conn_online, conn_offline, conn_syncing

## Tests added
- sidebar footer (`apps/web/src/components/sidebarFooter.test.tsx`)
- shows the connection state and the System health link to a System Admin only (`apps/web/src/components/sidebarFooter.test.tsx`)
- does not show the link to a person who is not a System Admin (`apps/web/src/components/sidebarFooter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/SidebarFooter.tsx`
- `apps/web/src/globals.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/vite.config.ts`
Tests:
- `apps/web/src/components/sidebarFooter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-shell-sidebar-footer.md`
