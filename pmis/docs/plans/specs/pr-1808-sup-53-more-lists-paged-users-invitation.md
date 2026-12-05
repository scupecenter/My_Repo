# SUP-53 more lists paged (Users, Invitations, Site drafts, Gate log)

Spec note for PR #1808, extracted from the diff against its base branch (`feat/cursor-lists-work-wh`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SUP-53 more lists paged (Users, Invitations, Site drafts, Gate log)
- Base branch: `feat/cursor-lists-work-wh`
- Size: 13 files changed, 120 insertions(+), 19 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- admin lists read in pages (`apps/web/src/pages/cursorListsAdmin.test.tsx`)
- Users asks for 200, loads the next page on request and keeps the first rows (`apps/web/src/pages/cursorListsAdmin.test.tsx`)
- Invitations loads the next page on request (`apps/web/src/pages/cursorListsAdmin.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/admin.ts`
- `apps/web/src/api/invitations.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/Warehouse.tsx`
Tests:
- `apps/web/src/pages/cursorListsAdmin.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-sup53-more-lists-paged.md`
- `docs/specs/sup-53-paged-lists-gap.md`
