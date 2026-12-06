# ENG-3: comments in the global search (option, off by default)

Spec note for PR #1554, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-3: comments in the global search (option, off by default)
- Base branch: `main`
- Size: 25 files changed, 714 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1445_search_comments.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/search/search-comments.controller.ts`)
- PUT / (`apps/api/src/search/search-comments.controller.ts`)

## Contract paths added
- /settings/documents/search-comments

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (5): linked, comments, title, note, hint
- ar (5): linked, comments, title, note, hint

## Tests added
- comments in search, the option (`apps/api/test/search-comments-setting.test.ts`)
- is off by default and only an admin reads it (`apps/api/test/search-comments-setting.test.ts`)
- is changed only by an admin with a reason and a version, and records before and after (`apps/api/test/search-comments-setting.test.ts`)
- GET /search comments (0.15.1456, off by default) (`apps/api/test/search.test.ts`)
- has no comments group while the option is off, and finds a task comment only for people who can open the task (`apps/api/test/search.test.ts`)
- also finds meeting minutes (step 3; status updates cannot be removed again, so they are not seeded here) while the option is on, and nothing while it is off (`apps/api/test/search.test.ts`)
- comments in search option (`apps/web/src/pages/settings/searchComments.test.tsx`)
- is off by default, saves with a reason and moves the version (`apps/web/src/pages/settings/searchComments.test.tsx`)
- the server refuses a missing reason and a stale version (`apps/web/src/pages/settings/searchComments.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1445_search_comments/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/search/search-comments.controller.ts`
- `apps/api/src/search/search-comments.schema.ts`
- `apps/api/src/search/search-comments.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/search.ts`
- `apps/web/src/api/searchComments.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/DocumentSearchIndex.tsx`
- `apps/web/src/pages/settings/SearchCommentsOption.tsx`
- `contracts/openapi.yaml`
- `db/sql/1445_search_comments.sql`
Tests:
- `apps/api/test/search-comments-setting.test.ts`
- `apps/api/test/search.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/searchComments.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-search-comments-option.md`
- `docs/customer/search-and-comments.md`
- `docs/reference/relations-map.md`
- `docs/spec/search-comments.md`
