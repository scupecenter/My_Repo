# feat: admin hides menu items for everyone (0994, N6 part 1)

Spec note for PR #1102, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: admin hides menu items for everyone (0994, N6 part 1)
- Base branch: `main`
- Size: 19 files changed, 350 insertions(+), 30 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0994_menu_defaults.sql, 994_menu_defaults.sql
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
- en (3): hide_all, show_all, hide_note
- ar (3): hide_all, show_all, hide_note

## Tests added
- the menu section (0994): a list of menu keys, closed, never the dashboard, saved on its own, and the other sections keep their value (`apps/api/test/ui-features.test.ts`)
- withOrgHidden (the menu hidden for everyone, 0994) (`apps/web/src/lib/orgHidden.test.ts`)
- adds the organization list to the personal one, without repeats, and never hides the dashboard (`apps/web/src/lib/orgHidden.test.ts`)
- returns the personal choice unchanged when nothing is hidden for everyone (`apps/web/src/lib/orgHidden.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0994_menu_defaults/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/NavLayoutEditor.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/sidebarPrefs.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/MenuGroup.tsx`
- `contracts/openapi.yaml`
- `db/sql/0994_menu_defaults.sql`
- `db/sql/994_menu_defaults.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/lib/orgHidden.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1102.md`
