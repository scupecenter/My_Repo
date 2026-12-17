# feat(web): load more pages and count line for Documents, Library types and Announcements

Spec note for PR #1380, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): load more pages and count line for Documents, Library types and Announcements
- Base branch: `main`
- Size: 14 files changed (prepared on main 0b9d15be653d in wave11 prep; insertions/deletions in the prepared diff)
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
- en (6): shown_of, shown_more, button, failed, retry, shown_all
- ar (6): shown_of, shown_more, button, failed, retry, shown_all

## Tests added
- lists read in pages (200 at a time) (`apps/web/src/pages/cursorLists.test.tsx`)
- Announcements asks for 200, shows the count of the total and loads the next page on request, keeping the first rows (`apps/web/src/pages/cursorLists.test.tsx`)
- shows no button when the whole list fits in one page, keeps the count, and says "more available" when the server sends no total (`apps/web/src/pages/cursorLists.test.tsx`)
- a failed next page keeps the rows already shown, says so, and retries the same cursor (`apps/web/src/pages/cursorLists.test.tsx`)
- the site Documents table uses its own single Load more control and keeps the rows already shown (`apps/web/src/pages/cursorLists.test.tsx`)

## Files
Code:
- `apps/web/src/api/cursorList.ts`
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/msg.ts`
- `apps/web/src/components/LoadMore.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
Tests:
- `apps/web/src/pages/cursorLists.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-cursor-lists-docs-lib-ann.md`
