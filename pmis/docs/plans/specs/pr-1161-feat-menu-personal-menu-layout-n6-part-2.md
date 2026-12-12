# feat(menu): personal menu layout (N6 part 2, 0995)

Spec note for PR #1161, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(menu): personal menu layout (N6 part 2, 0995)
- Base branch: `main`
- Size: 18 files changed, 395 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0995_sidebar_layout.sql, 995_sidebar_layout.sql
- Contract (`contracts/openapi.yaml`): changed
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
- en (4): heading_up, heading_down, move_to, my_menu
- ar (4): heading_up, heading_down, move_to, my_menu

## Tests added
- 0995: saves the personal menu layout (moves, heading order) and rejects bad shapes (`apps/api/test/ui-identity.test.ts`)
- N6 part 2: the personal menu layout (moves and heading order) (`apps/web/src/lib/sidebarPrefs.test.ts`)
- moves a screen under another heading and keeps the rest (`apps/web/src/lib/sidebarPrefs.test.ts`)
- ignores a move to a heading that does not exist (`apps/web/src/lib/sidebarPrefs.test.ts`)
- never moves an admin-only screen, nor anything into the Admin heading (`apps/web/src/lib/sidebarPrefs.test.ts`)
- orders the main headings and keeps Admin last (`apps/web/src/lib/sidebarPrefs.test.ts`)
- hiding still only hides a moved screen (`apps/web/src/lib/sidebarPrefs.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0995_sidebar_layout/migration.sql`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/sidebarPrefs.ts`
- `apps/web/src/mocks/handlers.profile.ts`
- `apps/web/src/pages/Profile.tsx`
- `contracts/openapi.yaml`
- `db/sql/0995_sidebar_layout.sql`
- `db/sql/995_sidebar_layout.sql`
Tests:
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/lib/sidebarPrefs.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1161.md`
