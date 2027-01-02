# feat(nav): Library menu gets Document templates and Photo gallery (decision 6)

Spec note for PR #1092, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(nav): Library menu gets Document templates and Photo gallery (decision 6)
- Base branch: `main`
- Size: 11 files changed, 69 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 202701021655_library_menu.sql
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
- en (2): library.templates, library.media
- ar (2): library.templates, library.media

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021655_library_menu/migration.sql`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Profile.tsx`
- `db/sql/202701021655_library_menu.sql`
Tests:
- `apps/web/src/components/navLayout.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-library-menu-entries.md`
