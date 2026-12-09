# fix(web): My Work, Announcements, As-Built, New Site, MenuGroup read states

Spec note for PR #2698, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): My Work, Announcements, As-Built, New Site, MenuGroup read states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/MenuGroup.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/readStatesPages3.test.tsx`
## Tests
- `apps/web/src/pages/readStatesPages3.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-pages-states-3.md`
